"""Summarise the latest persistent-topic measurements without per-topic broker calls."""

from collections import Counter
from datetime import datetime

from pydantic import BaseModel

from app.models import SubscriptionStats, TopicStats
from app.repositories.stats import Measurements


class BacklogTopic(BaseModel):
    tenant: str
    namespace: str
    topic: str
    messages: int


class DashboardSnapshot(BaseModel):
    sampled_at: datetime | None
    subscriptions: int
    consumers: int
    throughput_in: float
    throughput_out: float
    storage_size: int
    backlog: int
    largest_backlogs: list[BacklogTopic]


async def dashboard_snapshot(measurements: Measurements) -> DashboardSnapshot:
    topics = await measurements.latest(TopicStats)
    subscriptions = await measurements.latest(SubscriptionStats)
    backlog: Counter[tuple[str, str, str]] = Counter()
    for sub in subscriptions:
        if sub.msg_backlog > 0:
            backlog[sub.tenant, sub.namespace, sub.topic] += sub.msg_backlog

    return DashboardSnapshot(
        sampled_at=max((row.collected_at for row in topics), default=None),
        subscriptions=len(subscriptions),
        consumers=sum(sub.consumer_count for sub in subscriptions),
        throughput_in=sum(row.msg_throughput_in for row in topics),
        throughput_out=sum(row.msg_throughput_out for row in topics),
        storage_size=sum(row.storage_size for row in topics),
        backlog=backlog.total(),
        largest_backlogs=[
            BacklogTopic(tenant=t, namespace=ns, topic=name, messages=count)
            for (t, ns, name), count in backlog.most_common(5)
        ],
    )
