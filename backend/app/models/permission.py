"""Permission model for RBAC."""

import enum

from app.models.base import BaseModel


class PermissionAction(str, enum.Enum):
    """Available permission actions (Pulsar operations)."""

    produce = "produce"
    consume = "consume"
    functions = "functions"
    sources = "sources"
    sinks = "sinks"
    packages = "packages"
    admin = "admin"
    read = "read"
    write = "write"


class ResourceLevel(str, enum.Enum):
    """Resource levels for permissions."""

    cluster = "cluster"
    tenant = "tenant"
    namespace = "namespace"
    topic = "topic"


class Permission(BaseModel):
    """Permission definition for RBAC."""

    action: PermissionAction
    resource_level: ResourceLevel
    description: str | None = None

    def __repr__(self) -> str:
        return f"<Permission(action='{self.action}', resource_level='{self.resource_level}')>"

    @property
    def full_name(self) -> str:
        """Get full permission name like 'produce:topic'."""
        return f"{self.action.value}:{self.resource_level.value}"
