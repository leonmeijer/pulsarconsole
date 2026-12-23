"""Cleanup tasks for old data."""

import asyncio
from datetime import datetime, timedelta, timezone

from app.config import settings
from app.core.database import worker_session_factory
from app.core.logging import get_logger
from app.repositories.stats import Measurements
from app.worker.celery_app import celery_app

logger = get_logger(__name__)


def run_async(coro):
    """Run async coroutine in sync context."""
    loop = asyncio.new_event_loop()
    asyncio.set_event_loop(loop)
    try:
        return loop.run_until_complete(coro)
    finally:
        loop.close()


async def _cleanup_old_stats_async(retention_days: int = 7):
    """Delete statistics older than retention period."""
    async with worker_session_factory() as session:
        return await Measurements(session).cleanup(retention_days)


async def _cleanup_old_audit_async(retention_days: int = 90):
    """Delete audit events older than retention period."""
    cutoff = datetime.now(timezone.utc) - timedelta(days=retention_days)

    async with worker_session_factory() as session:
        from app.repositories.audit import AuditRepository

        return await AuditRepository(session).delete_before(cutoff)


@celery_app.task(bind=True, max_retries=3)
def cleanup_old_stats(self):
    """Clean up statistics older than retention period."""
    logger.info("Starting old stats cleanup")
    try:
        retention_days = getattr(settings, "stats_retention_days", 7)
        deleted = run_async(_cleanup_old_stats_async(retention_days))
        logger.info(
            "Old stats cleanup completed",
            topic_stats=deleted["topic_stats"],
            subscription_stats=deleted["subscription_stats"],
            broker_stats=deleted["broker_stats"],
        )
        return deleted
    except Exception as e:
        logger.error("Old stats cleanup failed", error=str(e))
        raise self.retry(exc=e, countdown=60 * (self.request.retries + 1))


@celery_app.task(bind=True, max_retries=3)
def cleanup_old_audit(self):
    """Clean up audit events older than retention period."""
    logger.info("Starting old audit cleanup")
    try:
        retention_days = getattr(settings, "audit_retention_days", 90)
        deleted = run_async(_cleanup_old_audit_async(retention_days))
        logger.info("Old audit cleanup completed", deleted=deleted)
        return {"deleted": deleted}
    except Exception as e:
        logger.error("Old audit cleanup failed", error=str(e))
        raise self.retry(exc=e, countdown=60 * (self.request.retries + 1))
