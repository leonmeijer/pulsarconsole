"""Notification delivery tracking model."""

import uuid
from datetime import datetime
from enum import StrEnum

from app.models.base import BaseModel


class DeliveryStatus(StrEnum):
    """Status of a notification delivery."""

    PENDING = "pending"
    SENT = "sent"
    FAILED = "failed"


class NotificationDelivery(BaseModel):
    """Tracks delivery of notifications to external channels."""

    notification_id: uuid.UUID
    channel_id: uuid.UUID
    status: str = DeliveryStatus.PENDING.value
    attempts: int = 0
    last_attempt_at: datetime | None = None
    error_message: str | None = None

    def __repr__(self) -> str:
        return f"<NotificationDelivery(notification={self.notification_id}, channel={self.channel_id}, status='{self.status}')>"
