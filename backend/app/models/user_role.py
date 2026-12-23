"""User-Role mapping model for RBAC."""

import uuid

from pydantic import Field

from app.models.base import BaseModel
from app.models.role import Role


class UserRole(BaseModel):
    """Maps users to roles."""

    role: Role | None = Field(default=None, exclude=True)
    user_id: uuid.UUID
    role_id: uuid.UUID
    assigned_by: uuid.UUID | None = None

    def __repr__(self) -> str:
        return f"<UserRole(user_id='{self.user_id}', role_id='{self.role_id}')>"
