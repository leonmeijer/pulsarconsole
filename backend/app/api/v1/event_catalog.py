"""Compare the active broker's pinned contracts with read-only statistics."""

import hashlib
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, HTTPException, Response

from app.api.deps import CurrentApprovedUser, DbSession
from app.config import settings
from app.models import Environment, SubscriptionStats, TopicStats
from app.repositories.stats import Measurements
from app.services.event_catalog import Catalog, read_catalog

router = APIRouter(prefix="/event-catalog", tags=["Event catalog"])


def compare(
    catalog: Catalog, topics: list[TopicStats], subscriptions: list[SubscriptionStats]
) -> dict:
    def uri(sample):
        return f"persistent://{sample.tenant}/{sample.namespace}/{sample.topic}"

    observed = {uri(t): t.collected_at for t in topics}
    compact = {e.topicSha256 for e in catalog.quarantine if e.topicSha256}
    if compact:
        observed = {
            t: ts
            for t, ts in observed.items()
            if hashlib.sha256(t.encode()).hexdigest() not in compact
        }
    for entry in catalog.quarantine:
        if not entry.topicSha256:
            observed.pop(entry.topic, None)
    samples = {(uri(s), s.subscription): s for s in subscriptions}
    cutoff = datetime.now(UTC) - timedelta(minutes=5)
    result = catalog.model_dump(exclude={"adminUrl", "preview", "scalers"})
    scalers: dict[tuple[str, str], list[str]] = {}
    for name, triggers in catalog.scalers.items():
        for trigger in triggers:
            scalers.setdefault((trigger.route, trigger.subscription), []).append(name)
    if (
        settings.event_catalog_project
        and settings.gitlab_url
        and settings.gitlab_url.startswith("https://")
    ):
        result["editUrl"] = (
            f"{settings.gitlab_url.rstrip('/')}/{settings.event_catalog_project}/-/edit/main/routes.yaml"
        )
    for route in result["topics"]:
        topic = route["topic"]
        route["sampledAt"] = observed.pop(topic, None)
        for sub in route["subscriptions"]:
            sub["scalers"] = scalers.get((route["id"], sub["name"]), [])
            sample = samples.pop((topic, sub["name"]), None)
            if sample is None:
                sub["status"] = "Unknown"
                continue
            sub["sampledAt"] = sample.collected_at
            if sample.collected_at < cutoff:
                sub["status"] = "Stale"
                continue
            sub["consumers"] = sample.consumer_count
            sub["backlog"] = sample.msg_backlog
            sub["status"] = (
                "Connected"
                if sample.consumer_count
                else "Waiting"
                if sample.msg_backlog
                else "Idle"
            )
    result["unregistered"] = sorted(observed)
    result["extraSubscriptions"] = sorted(samples)
    return result


@router.get("")
async def event_catalog(user: CurrentApprovedUser, db: DbSession, response: Response) -> dict:
    if not user.is_global_admin:
        raise HTTPException(403, "Global administrator access required")
    response.headers["Cache-Control"] = "private, no-store"
    env = db.first(Environment, is_active=True)
    catalog = read_catalog(env.admin_url) if env else None
    if not catalog:
        raise HTTPException(404, "No event catalog configured for the active broker.")
    samples = Measurements(db, env.id)
    return compare(
        catalog, await samples.latest(TopicStats), await samples.latest(SubscriptionStats)
    )
