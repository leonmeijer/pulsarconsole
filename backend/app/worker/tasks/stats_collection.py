"""Statistics collection tasks."""

import asyncio
from datetime import UTC, datetime
from itertools import batched
from uuid import UUID

from app.config import settings
from app.core.database import worker_session_factory
from app.core.events import event_bus
from app.core.logging import get_logger
from app.models.stats import BrokerStats, SubscriptionStats, TopicStats
from app.ontology.observations import Topology
from app.repositories.environment import EnvironmentRepository
from app.repositories.stats import Measurements
from app.services.pulsar_admin import PulsarAdminService

logger = get_logger(__name__)


async def _get_pulsar_client() -> tuple[PulsarAdminService, UUID] | tuple[None, None]:
    """Get Pulsar client and environment ID from environment configuration."""
    async with worker_session_factory() as session:
        env_repo = EnvironmentRepository(session)
        env = await env_repo.get_active()
        if not env:
            return None, None
        token = env_repo.get_decrypted_token(env)
        return PulsarAdminService(admin_url=env.admin_url, auth_token=token), env.id


def _clients(stats: dict) -> dict:
    def names(entries, key):
        return sorted(
            {
                entry[key]
                for entry in entries or []
                if isinstance(entry, dict) and isinstance(entry.get(key), str) and entry[key]
            }
        )

    subscriptions = stats.get("subscriptions") or {}
    return {
        "producers": names(stats.get("publishers"), "producerName"),
        "subscriptions": {
            name: names(details.get("consumers"), "consumerName")
            for name, details in subscriptions.items()
            if isinstance(details, dict)
        },
    }


async def _enrich(client, rows, topology):
    async def fetch(row):
        metadata = await client.topic_metadata(row.tenant, row.namespace, row.topic)
        topology.topics[row.id].update(metadata)

    # At most eight additional requests in flight. One budget for the entire sweep.
    try:
        async with asyncio.timeout(5):
            for page in batched(rows, 4):
                await asyncio.gather(*(fetch(row) for row in page))
    except TimeoutError:
        logger.warning("Pulsar metadata deadline reached, keeping collected observations")


async def _collect_topic_stats_async():
    """Async implementation of topic stats collection."""
    client, env_id = await _get_pulsar_client()
    if client is None or env_id is None:
        logger.warning("No environment configured, skipping topic stats collection")
        return 0

    collected = 0
    try:
        # Get all tenants
        tenants = await client.get_tenants()

        all_stats = []
        topology = Topology()
        for tenant in tenants:
            try:
                info = await client.get_tenant(tenant)
                topology.clusters[tenant] = [
                    c for c in info.get("allowedClusters") or [] if isinstance(c, str) and c
                ]
            except Exception:
                logger.warning("Tenant cluster list unavailable", tenant=tenant)
                topology.clusters[tenant] = []
            try:
                namespaces = await client.get_namespaces(tenant)
                for ns_full in namespaces:
                    ns = ns_full.split("/")[-1] if "/" in ns_full else ns_full
                    try:
                        topology.namespaces.add((tenant, ns))
                        # Get persistent topics
                        topics = await client.get_topics(tenant, ns, persistent=True)
                        for topic_full in topics:
                            try:
                                # Extract topic name
                                parts = topic_full.removeprefix("persistent://").split("/", 2)
                                topic_name = parts[-1] if len(parts) > 2 else topic_full

                                stats = await client.get_topic_stats(topic_full)

                                topic_stats = TopicStats(
                                    environment_id=env_id,
                                    topic=topic_name,
                                    tenant=tenant,
                                    namespace=ns,
                                    msg_rate_in=stats.get("msgRateIn", 0),
                                    msg_rate_out=stats.get("msgRateOut", 0),
                                    msg_throughput_in=stats.get("msgThroughputIn", 0),
                                    msg_throughput_out=stats.get("msgThroughputOut", 0),
                                    storage_size=int(stats.get("storageSize", 0)),
                                    backlog_size=int(stats.get("backlogSize", 0)),
                                    collected_at=datetime.now(UTC),
                                )
                                topology.topics[topic_stats.id] = _clients(stats)
                                all_stats.append(topic_stats)
                            except Exception as e:
                                logger.warning(
                                    "Failed to get stats for topic",
                                    topic=topic_full,
                                    error=str(e),
                                )
                    except Exception as e:
                        logger.warning(
                            "Failed to get topics for namespace",
                            namespace=ns_full,
                            error=str(e),
                        )
            except Exception as e:
                logger.warning(
                    "Failed to get namespaces for tenant",
                    tenant=tenant,
                    error=str(e),
                )

        await _enrich(client, all_stats, topology)
        # Batch insert stats
        async with worker_session_factory() as session:
            collected = await Measurements(session, env_id).publish(
                TopicStats, all_stats, topology=topology
            )

        # Trigger real-time UI refresh for stats and lists
        # This ensures changes made outside the console are eventually reflected
        await event_bus.publish("TOPICS_UPDATED")
        await event_bus.publish("NAMESPACES_UPDATED")
        await event_bus.publish("TENANTS_UPDATED")

    finally:
        await client.close()

    return collected


async def _collect_subscription_stats_async():
    """Async implementation of subscription stats collection."""
    client, env_id = await _get_pulsar_client()
    if client is None or env_id is None:
        logger.warning("No environment configured, skipping subscription stats collection")
        return 0

    collected = 0
    try:
        tenants = await client.get_tenants()

        all_stats = []
        for tenant in tenants:
            try:
                namespaces = await client.get_namespaces(tenant)
                for ns_full in namespaces:
                    ns = ns_full.split("/")[-1] if "/" in ns_full else ns_full
                    try:
                        topics = await client.get_topics(tenant, ns, persistent=True)
                        for topic_full in topics:
                            try:
                                parts = topic_full.removeprefix("persistent://").split("/", 2)
                                topic_name = parts[-1] if len(parts) > 2 else topic_full

                                stats = await client.get_topic_stats(topic_full)

                                for sub_name, sub_stats in stats.get("subscriptions", {}).items():
                                    sub = SubscriptionStats(
                                        environment_id=env_id,
                                        topic=topic_name,
                                        subscription=sub_name,
                                        tenant=tenant,
                                        namespace=ns,
                                        msg_backlog=int(sub_stats.get("msgBacklog", 0)),
                                        msg_rate_out=sub_stats.get("msgRateOut", 0),
                                        msg_throughput_out=sub_stats.get("msgThroughputOut", 0),
                                        consumer_count=len(sub_stats.get("consumers", [])),
                                        collected_at=datetime.now(UTC),
                                    )
                                    all_stats.append(sub)
                            except Exception as e:
                                logger.warning(
                                    "Failed to get subscription stats",
                                    topic=topic_full,
                                    error=str(e),
                                )
                    except Exception:
                        pass
            except Exception:
                pass

        async with worker_session_factory() as session:
            collected = await Measurements(session, env_id).publish(SubscriptionStats, all_stats)

    finally:
        await client.close()

    return collected


async def _collect_broker_stats_async():
    """Async implementation of broker stats collection."""
    client, env_id = await _get_pulsar_client()
    if client is None or env_id is None:
        logger.warning("No environment configured, skipping broker stats collection")
        return 0

    collected = 0
    try:
        brokers = await client.get_active_brokers()

        all_stats = []
        for broker_url in brokers:
            try:
                stats = await client.get_broker_stats(broker_url)
                load = await client.get_broker_load(broker_url)

                broker_stats = BrokerStats(
                    environment_id=env_id,
                    broker_url=broker_url,
                    msg_rate_in=stats.get("msgRateIn", 0),
                    msg_rate_out=stats.get("msgRateOut", 0),
                    cpu_usage=load.get("cpu", {}).get("usage", 0),
                    memory_usage=load.get("memory", {}).get("usage", 0),
                    direct_memory_usage=load.get("directMemory", {}).get("usage", 0),
                    collected_at=datetime.now(UTC),
                )
                all_stats.append(broker_stats)
            except Exception as e:
                logger.warning(
                    "Failed to get stats for broker",
                    broker=broker_url,
                    error=str(e),
                )

        async with worker_session_factory() as session:
            collected = await Measurements(session, env_id).publish(
                BrokerStats,
                all_stats,
                topology=Topology(brokers={settings.pulsar_cluster: brokers}),
            )

        # Trigger UI refresh for brokers
        await event_bus.publish("BROKERS_UPDATED")

    finally:
        await client.close()

    return collected
