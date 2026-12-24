"""Check the public workspace contract and real environment-scoped dashboard totals."""

from types import SimpleNamespace

from app.api.v1.brokers import overview
from app.models import Environment, SubscriptionStats, TopicStats
from app.repositories.stats import Measurements
from app.services.dashboard import dashboard_snapshot


async def test_public_workspace_manifest(async_client):
    response = await async_client.get("/api/v1/integrations/fabrica/manifest")
    assert response.status_code == 200
    manifest = response.json()
    assert manifest["id"] == "pulsar"
    assert manifest["protocol"] == "indentia.workspace/1"
    assert manifest["oidcAudience"] is None
    screens = manifest["screens"]
    assert len({s["id"] for s in screens}) == len(screens)
    assert all("page" not in s for s in screens)
    detail = next(s for s in screens if s["id"] == "subscription")
    assert detail["object"] == "id" and detail["detailOnly"]


async def test_snapshot_uses_latest_batch_and_groups_by_full_path(db_session):
    env = Environment(name="one", admin_url="http://pulsar")
    db_session.add(env)
    await db_session.commit()
    samples = Measurements(db_session, env.id)
    assert (await dashboard_snapshot(samples)).sampled_at is None
    base = {"environment_id": env.id, "tenant": "public", "topic": "events"}
    topics = [
        TopicStats(**base, namespace="one", storage_size=120, msg_throughput_in=1.5),
        TopicStats(**base, namespace="two", storage_size=22, msg_throughput_out=2),
    ]
    await samples.publish(TopicStats, topics)
    await samples.publish(
        SubscriptionStats,
        [
            SubscriptionStats(**base, namespace="old", subscription="x", msg_backlog=999),
        ],
    )
    await samples.publish(
        SubscriptionStats,
        [
            SubscriptionStats(
                **base, namespace=ns, subscription=sub, msg_backlog=n, consumer_count=1
            )
            for ns, sub, n in [("one", "a", 3), ("two", "b", 7), ("one", "b", 5), ("two", "c", 0)]
        ],
    )
    result = await dashboard_snapshot(samples)
    assert result.sampled_at == max(t.collected_at for t in topics)
    assert result.backlog == 15
    assert result.subscriptions == result.consumers == 4
    assert (result.storage_size, result.throughput_in, result.throughput_out) == (142, 1.5, 2)
    assert [(b.namespace, b.messages) for b in result.largest_backlogs] == [("one", 8), ("two", 7)]


async def test_overview_with_tenant_access_cannot_read_cluster_snapshot():
    assert await overview(SimpleNamespace(is_global_admin=False), None) is None
