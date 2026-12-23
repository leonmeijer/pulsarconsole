"""Aggregation computation tasks."""

import asyncio
from collections.abc import Coroutine
from typing import Any, TypedDict

from app.core.database import worker_session_factory
from app.core.logging import get_logger
from app.core.redis import close_redis
from app.models.stats import Aggregation, SubscriptionStats, TopicStats
from app.repositories.stats import Measurements
from app.worker.celery_app import celery_app

logger = get_logger(__name__)


def run_async(coro: Coroutine[Any, Any, int]) -> int:
    """Run async coroutine in sync context."""
    loop = asyncio.new_event_loop()
    asyncio.set_event_loop(loop)
    try:
        return loop.run_until_complete(coro)
    finally:
        loop.run_until_complete(close_redis())
        loop.close()


class Totals(TypedDict):
    topic_count: int
    total_msg_rate_in: float
    total_msg_rate_out: float
    total_backlog: int
    total_storage_size: int


async def _compute_aggregations_async() -> int:
    """Compute aggregations from latest topic and subscription stats."""
    async with worker_session_factory() as session:
        measurements = Measurements(session)
        env_id = measurements.environment_id
        if not env_id:
            return 0
        stats_list = await measurements.latest(TopicStats)
        sub_stats_list = await measurements.latest(SubscriptionStats)
        # Build backlog map from subscription stats (tenant, namespace) -> total_backlog
        backlog_by_namespace = {}
        for sub_stat in sub_stats_list:
            key = (sub_stat.tenant, sub_stat.namespace)
            if key not in backlog_by_namespace:
                backlog_by_namespace[key] = 0
            backlog_by_namespace[key] += sub_stat.msg_backlog or 0

        # Aggregate by namespace
        namespace_aggs: dict[tuple[str, str], Totals] = {}
        for stat in stats_list:
            key = (stat.tenant, stat.namespace)
            if key not in namespace_aggs:
                namespace_aggs[key] = {
                    "topic_count": 0,
                    "total_msg_rate_in": 0,
                    "total_msg_rate_out": 0,
                    "total_backlog": 0,
                    "total_storage_size": 0,
                }
            agg = namespace_aggs[key]
            agg["topic_count"] += 1
            agg["total_msg_rate_in"] += stat.msg_rate_in or 0
            agg["total_msg_rate_out"] += stat.msg_rate_out or 0
            agg["total_storage_size"] += stat.storage_size or 0

        # Add backlog from subscription stats
        for key, backlog in backlog_by_namespace.items():
            if key in namespace_aggs:
                namespace_aggs[key]["total_backlog"] = backlog
            else:
                # Namespace has subscriptions but no topic stats yet
                namespace_aggs[key] = {
                    "topic_count": 0,
                    "total_msg_rate_in": 0,
                    "total_msg_rate_out": 0,
                    "total_backlog": backlog,
                    "total_storage_size": 0,
                }

        # Aggregate by tenant
        tenant_aggs: dict[str, Totals] = {}
        for (tenant, _namespace), ns_agg in namespace_aggs.items():
            if tenant not in tenant_aggs:
                tenant_aggs[tenant] = {
                    "topic_count": 0,
                    "total_msg_rate_in": 0,
                    "total_msg_rate_out": 0,
                    "total_backlog": 0,
                    "total_storage_size": 0,
                }
            t_agg = tenant_aggs[tenant]
            t_agg["topic_count"] += ns_agg["topic_count"]
            t_agg["total_msg_rate_in"] += ns_agg["total_msg_rate_in"]
            t_agg["total_msg_rate_out"] += ns_agg["total_msg_rate_out"]
            t_agg["total_backlog"] += ns_agg["total_backlog"]
            t_agg["total_storage_size"] += ns_agg["total_storage_size"]

        rows = [
            Aggregation(
                environment_id=env_id,
                aggregation_type="namespace",
                aggregation_key=f"{tenant}/{ns}",
                **values,
            )
            for (tenant, ns), values in namespace_aggs.items()
        ]
        rows.extend(
            Aggregation(
                environment_id=env_id, aggregation_type="tenant", aggregation_key=tenant, **values
            )
            for tenant, values in tenant_aggs.items()
        )
        return await measurements.publish(Aggregation, rows)


@celery_app.task(bind=True, max_retries=3)  # type: ignore[untyped-decorator]
def compute_aggregations(self: Any) -> dict[str, int]:
    """Compute tenant and namespace aggregations."""
    logger.info("Starting aggregation computation")
    try:
        count = run_async(_compute_aggregations_async())
        logger.info("Aggregation computation completed", aggregations=count)
        return {"aggregations": count}
    except Exception as e:
        logger.error("Aggregation computation failed", error=str(e))
        raise self.retry(exc=e, countdown=10 * (self.request.retries + 1))
