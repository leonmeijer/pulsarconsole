"""Session model for user authentication sessions."""

import uuid
from datetime import datetime

from app.models.base import BaseModel


class Session(BaseModel):
    """User session for tracking authenticated sessions."""

    user_id: uuid.UUID
    access_token_hash: str
    refresh_token_encrypted: str | None = None
    expires_at: datetime
    ip_address: str | None = None
    user_agent: str | None = None
    is_revoked: bool = False

    def __repr__(self) -> str:
        return f"<Session(user_id='{self.user_id}', expires_at='{self.expires_at}')>"

    @property
    def is_expired(self) -> bool:
        """Check if session has expired."""
        from datetime import timezone

        return datetime.now(timezone.utc) > self.expires_at

    @property
    def is_valid(self) -> bool:
        """Check if session is valid (not expired and not revoked)."""
        return not self.is_expired and (not self.is_revoked)
