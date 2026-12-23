"""Repository for notification delivery tracking."""

from datetime import UTC, datetime
from uuid import UUID

from app.core.database import GraphSession
from app.models.notification_delivery import DeliveryStatus, NotificationDelivery
from app.repositories.base import BaseRepository


class NotificationDeliveryRepository(BaseRepository[NotificationDelivery]):
    """Repository for notification delivery operations."""

    def __init__(self, session: GraphSession) -> None:
        super().__init__(NotificationDelivery, session)

    async def get_for_notification(
        self,
        notification_id: UUID,
    ) -> list[NotificationDelivery]:
        return sorted(
            self.find(notification_id=notification_id), key=lambda d: d.created_at, reverse=True
        )

    async def get_for_channel(
        self,
        channel_id: UUID,
        limit: int = 100,
    ) -> list[NotificationDelivery]:
        return sorted(self.find(channel_id=channel_id), key=lambda d: d.created_at, reverse=True)[
            :limit
        ]

    async def get_pending(self, max_attempts: int = 3) -> list[NotificationDelivery]:
        return [
            d for d in self.find(status=DeliveryStatus.PENDING.value) if d.attempts < max_attempts
        ]

    async def mark_sent(self, delivery_id: UUID) -> bool:
        row = await self.get_by_id(delivery_id)
        if not row:
            return False
        row.attempts += 1
        row.last_attempt_at = datetime.now(UTC)
        row.status = DeliveryStatus.SENT.value
        row.error_message = None
        return True

    async def mark_failed(self, delivery_id: UUID, error: str) -> bool:
        row = await self.get_by_id(delivery_id)
        if not row:
            return False
        row.attempts += 1
        row.last_attempt_at = datetime.now(UTC)
        row.status = DeliveryStatus.FAILED.value
        row.error_message = error
        return True

    async def increment_attempt(self, delivery_id: UUID) -> bool:
        row = await self.get_by_id(delivery_id)
        if not row:
            return False
        row.attempts += 1
        row.last_attempt_at = datetime.now(UTC)
        return True

    async def reset_to_pending(self, delivery_id: UUID) -> bool:
        return (
            await self.update(delivery_id, status=DeliveryStatus.PENDING.value, error_message=None)
            is not None
        )
