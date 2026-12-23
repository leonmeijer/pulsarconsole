"""Audit event model for tracking administrative actions."""

from datetime import datetime
from enum import StrEnum
from typing import Any

from pydantic import Field

from app.models.base import BaseModel, now


class ActionType(StrEnum):
    """Types of audit actions."""

    CREATE = "create"
    UPDATE = "update"
    DELETE = "delete"
    READ = "read"
    SKIP_MESSAGES = "skip_messages"
    SKIP_ALL_MESSAGES = "skip_all_messages"
    RESET_CURSOR = "reset_cursor"
    EXPIRE_MESSAGES = "expire_messages"
    BROWSE_MESSAGES = "browse_messages"


class ResourceType(StrEnum):
    """Types of resources that can be audited."""

    ENVIRONMENT = "environment"
    TENANT = "tenant"
    NAMESPACE = "namespace"
    TOPIC = "topic"
    SUBSCRIPTION = "subscription"
    MESSAGE = "message"
    BROKER = "broker"


class AuditEvent(BaseModel):
    """Audit event for tracking all administrative actions."""

    user_id: str | None = None
    user_email: str | None = None
    action: str
    resource_type: str
    resource_id: str
    request_params: dict[str, Any] | None = None
    status: str
    error_message: str | None = None
    timestamp: datetime = Field(default_factory=now)

    def __repr__(self) -> str:
        return f"<AuditEvent(action='{self.action}', resource_type='{self.resource_type}', resource_id='{self.resource_id}')>"
