"""Cleanup tasks for old data."""

from datetime import UTC, datetime, timedelta

from app.core.database import worker_session_factory
from app.core.logging import get_logger
from app.repositories.stats import Measurements

logger = get_logger(__name__)


async def _cleanup_old_stats_async(retention_days: int = 7):
    """Delete statistics older than retention period."""
    async with worker_session_factory() as session:
        return await Measurements(session).cleanup(retention_days)


async def _cleanup_old_audit_async(retention_days: int = 90):
    """Delete audit events older than retention period."""
    cutoff = datetime.now(UTC) - timedelta(days=retention_days)

    async with worker_session_factory() as session:
        from app.repositories.audit import AuditRepository

        return await AuditRepository(session).delete_before(cutoff)
