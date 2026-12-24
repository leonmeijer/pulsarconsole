"""One asyncio scheduler in the single API process, with restartable CE job slots."""

import asyncio
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager
from dataclasses import dataclass, replace
from datetime import UTC, datetime, timedelta
from time import time
from uuid import UUID

from app.config import settings
from app.core.database import GraphSession
from app.core.indentiadb import IndentiaDB
from app.core.logging import get_logger
from app.models.notification_delivery import DeliveryStatus, NotificationDelivery
from app.worker.queue import LEASE_SECONDS, Job, Queue
from app.worker.tasks.aggregation import _compute_aggregations_async
from app.worker.tasks.alerts import check_alerts, cleanup_old_notifications
from app.worker.tasks.cleanup import _cleanup_old_audit_async, _cleanup_old_stats_async
from app.worker.tasks.notification_delivery import deliver
from app.worker.tasks.stats_collection import (
    _collect_broker_stats_async,
    _collect_subscription_stats_async,
    _collect_topic_stats_async,
)

logger = get_logger(__name__)


@dataclass(frozen=True)
class Schedule:
    run: Callable[[], Awaitable[object]]
    interval: int = 0
    hour: int = 0

    def next_due(self, now: int) -> int:
        if self.interval:
            return now + self.interval
        current = datetime.fromtimestamp(now, UTC)
        due = current.replace(hour=self.hour, minute=0, second=0, microsecond=0)
        if due <= current:
            due += timedelta(days=1)
        return int(due.timestamp())


def schedules() -> dict[str, Schedule]:
    return {
        "topics": Schedule(_collect_topic_stats_async, settings.stats_collection_interval),
        "subscriptions": Schedule(
            _collect_subscription_stats_async, settings.stats_collection_interval
        ),
        "brokers": Schedule(_collect_broker_stats_async, settings.broker_stats_interval),
        "aggregate": Schedule(_compute_aggregations_async, settings.aggregation_interval),
        "alerts": Schedule(check_alerts, 300),
        "cleanup-stats": Schedule(_cleanup_old_stats_async, hour=2),
        "cleanup-audit": Schedule(_cleanup_old_audit_async, hour=3),
        "cleanup-notifications": Schedule(cleanup_old_notifications, hour=4),
    }


class Scheduler:
    def __init__(self, queue: Queue):
        self.queue = queue
        self.periodic = schedules()
        self.failing: set[str] = {"startup"}

    @property
    def healthy(self) -> bool:
        return not self.failing

    async def initialize(self) -> None:
        now = int(time())
        existing = {job.name for job in await self.queue.list_jobs()}
        for name, schedule in self.periodic.items():
            if name not in existing:
                await self.queue.ensure(Job(name, schedule.next_due(now)))
        # Resume outstanding deliveries created by v2 before the queue existed.
        async with GraphSession() as session:
            for record in session.find(NotificationDelivery, status=DeliveryStatus.PENDING.value):
                job = Job.delivery(record.id)
                if job.name not in existing:
                    await self.queue.ensure(job)
        self.failing.discard("startup")

    async def execute(self, job: Job) -> None:
        started = int(time())
        claimed = await self.queue.claim(job, started)
        if not claimed:
            return
        schedule = self.periodic.get(job.name)
        replacement = None
        try:
            async with asyncio.timeout(LEASE_SECONDS - 30):
                if schedule:
                    await schedule.run()
                    # Skip missed intervals after downtime rather than replaying
                    # the same measurement many times with the current values.
                    next_due = schedule.next_due(started)
                    replacement = Job(job.name, next_due, last_success=int(time()))
                else:
                    identifier = UUID(job.name.removeprefix("deliver:"))
                    delay = await deliver(identifier)
                    if delay is not None:
                        replacement = Job(job.name, int(time()) + delay, job.attempts + 1)
        except Exception as exc:
            logger.warning("Job failed", job=job.name, error=type(exc).__name__)
            delay = min(300, 5 * 2 ** min(job.attempts, 6))
            replacement = replace(job, owner="", attempts=job.attempts + 1, due=int(time()) + delay)
        if not await self.queue.replace(claimed, replacement):
            logger.warning("Lost job lease", job=job.name)

    async def tick(self, lane: str = "all") -> None:
        jobs = await self.queue.list_jobs()
        due = {j.name: j for j in jobs if j.due <= time()}
        # Collect before aggregating. Avoid an unbounded fan-out on a backlog.
        for name in self.periodic:
            if lane != "delivery" and name in due:
                await self.execute(due.pop(name))
        if lane == "periodic":
            return
        deliveries = sorted(
            (j for j in due.values() if j.name.startswith("deliver:")),
            key=lambda j: (j.due, j.name),
        )
        for job in deliveries[:16]:
            await self.execute(job)

    async def run(self, lane: str) -> None:
        while True:
            try:
                await self.tick(lane)
                self.failing.discard(lane)
            except Exception as exc:
                self.failing.add(lane)
                logger.warning("Scheduler unavailable", lane=lane, error=type(exc).__name__)
            await asyncio.sleep(2)


@asynccontextmanager
async def background_jobs() -> AsyncIterator[Scheduler]:
    db = IndentiaDB()
    try:
        scheduler = Scheduler(Queue(db))
        await scheduler.initialize()
        # A slow outbound channel must not delay broker measurements.
        tasks = [
            asyncio.create_task(scheduler.run(lane), name=f"console-{lane}")
            for lane in ("periodic", "delivery")
        ]
        try:
            yield scheduler
        finally:
            for task in tasks:
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
    finally:
        await db.client.aclose()
