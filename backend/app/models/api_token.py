"""API Token model for programmatic access."""

import uuid
from datetime import datetime

from app.models.base import BaseModel


class ApiToken(BaseModel):
    """API Token for programmatic access to Pulsar Console."""

    user_id: uuid.UUID
    name: str
    token_hash: str
    token_prefix: str
    expires_at: datetime | None = None
    last_used_at: datetime | None = None
    is_revoked: bool = False
    scopes: list[str] | None = None

    def __repr__(self) -> str:
        return f"<ApiToken(name='{self.name}', user_id='{self.user_id}', prefix='{self.token_prefix}')>"

    @property
    def is_expired(self) -> bool:
        """Check if token has expired."""
        if self.expires_at is None:
            return False
        from datetime import timezone

        return datetime.now(timezone.utc) > self.expires_at

    @property
    def is_valid(self) -> bool:
        """Check if token is valid (not expired and not revoked)."""
        return not self.is_expired and (not self.is_revoked)

    @property
    def display_token(self) -> str:
        """Get display-safe token representation."""
        return f"{self.token_prefix}..."
