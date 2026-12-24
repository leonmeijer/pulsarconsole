"""Notification model for alerts and warnings."""

from enum import StrEnum
from typing import Any

from app.models.base import BaseModel


class NotificationType(StrEnum):
    """Types of notifications."""

    CONSUMER_DISCONNECT = "consumer_disconnect"
    BROKER_HEALTH = "broker_health"
    STORAGE_WARNING = "storage_warning"
    BACKLOG_WARNING = "backlog_warning"
    ERROR = "error"
    INFO = "info"


class NotificationSeverity(StrEnum):
    """Severity levels for notifications."""

    INFO = "info"
    WARNING = "warning"
    CRITICAL = "critical"


class Notification(BaseModel):
    """Notification for alerts and system events."""

    type: str
    severity: str
    title: str
    message: str
    resource_type: str | None = None
    resource_id: str | None = None
    extra_data: dict[str, Any] | None = None
    is_read: bool = False
    is_dismissed: bool = False

    def __repr__(self) -> str:
        return f"<Notification(type='{self.type}', severity='{self.severity}', title='{self.title[:30]}...')>"
