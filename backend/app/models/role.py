"""Role model for RBAC."""

import uuid

from pydantic import Field

from app.models.base import BaseModel
from app.models.role_permission import RolePermission


class Role(BaseModel):
    """Role definition for RBAC."""

    role_permissions: list[RolePermission] = Field(default_factory=list, exclude=True)
    environment_id: uuid.UUID
    name: str
    description: str | None = None
    is_system: bool = False

    def __repr__(self) -> str:
        return f"<Role(name='{self.name}', environment_id='{self.environment_id}')>"
