"""User model for authentication."""

from datetime import datetime

from pydantic import Field

from app.models.base import BaseModel
from app.models.user_role import UserRole


class User(BaseModel):
    """User model for OIDC authenticated users."""

    user_roles: list[UserRole] = Field(default_factory=list, exclude=True)
    email: str
    subject: str
    issuer: str
    display_name: str | None = None
    avatar_url: str | None = None
    is_active: bool = True
    is_global_admin: bool = False
    last_login_at: datetime | None = None
    theme_preference: str | None = "current-dark"
    theme_mode: str | None = "system"

    def __repr__(self) -> str:
        return f"<User(email='{self.email}', subject='{self.subject}')>"
