"""Notification channel configuration model."""

import uuid
from enum import StrEnum

from app.models.base import BaseModel


class ChannelType(StrEnum):
    """Types of notification channels."""

    EMAIL = "email"
    SLACK = "slack"
    WEBHOOK = "webhook"


class NotificationChannel(BaseModel):
    """Configuration for external notification channels."""

    name: str
    channel_type: str
    is_enabled: bool = True
    severity_filter: list[str] | None = None
    type_filter: list[str] | None = None
    config_encrypted: str
    created_by_id: uuid.UUID | None = None

    def __repr__(self) -> str:
        return f"<NotificationChannel(name='{self.name}', type='{self.channel_type}', enabled={self.is_enabled})>"
