"""Notification repository for notification data access."""

from datetime import datetime
from typing import Any
from uuid import UUID

from app.core.database import GraphSession
from app.models.notification import Notification
from app.repositories.base import BaseRepository


class NotificationRepository(BaseRepository[Notification]):
    """Repository for notification operations."""

    def __init__(self, session: GraphSession) -> None:
        super().__init__(Notification, session)

    async def create_notification(
        self,
        type: str,
        severity: str,
        title: str,
        message: str,
        resource_type: str | None = None,
        resource_id: str | None = None,
        extra_data: dict[str, Any] | None = None,
    ) -> Notification:
        """Create a new notification."""
        return await self.create(
            type=type,
            severity=severity,
            title=title,
            message=message,
            resource_type=resource_type,
            resource_id=resource_id,
            extra_data=extra_data,
            is_read=False,
            is_dismissed=False,
        )

    async def get_notifications(
        self,
        type: str | None = None,
        severity: str | None = None,
        is_read: bool | None = None,
        include_dismissed: bool = False,
        limit: int = 50,
        offset: int = 0,
    ) -> list[Notification]:
        rows = [
            n
            for n in self.find()
            if (include_dismissed or not n.is_dismissed)
            and (not type or n.type == type)
            and (not severity or n.severity == severity)
            and (is_read is None or n.is_read == is_read)
        ]
        return sorted(rows, key=lambda n: n.created_at, reverse=True)[offset : offset + limit]

    async def get_unread_count(self) -> int:
        return len(self.find(is_read=False, is_dismissed=False))

    async def mark_as_read(self, notification_id: UUID) -> bool:
        return await self.update(notification_id, is_read=True) is not None

    async def mark_all_as_read(self) -> int:
        rows = self.find(is_read=False)
        for n in rows:
            n.is_read = True
        return len(rows)

    async def dismiss(self, notification_id: UUID) -> bool:
        return await self.update(notification_id, is_dismissed=True) is not None

    async def dismiss_all(self) -> int:
        rows = self.find(is_dismissed=False)
        for n in rows:
            n.is_dismissed = True
        return len(rows)

    async def find_existing(
        self,
        type: str,
        resource_type: str | None,
        resource_id: str | None,
        since: datetime | None = None,
    ) -> Notification | None:
        return max(
            (
                n
                for n in self.find(type=type, is_dismissed=False)
                if (not resource_type or n.resource_type == resource_type)
                and (not resource_id or n.resource_id == resource_id)
                and (not since or n.created_at >= since)
            ),
            key=lambda n: n.created_at,
            default=None,
        )

    async def cleanup_old(self, days: int = 30) -> int:
        from datetime import UTC, timedelta

        cutoff = datetime.now(UTC) - timedelta(days=days)
        return await self.session.remove([n for n in self.find() if n.created_at < cutoff])
