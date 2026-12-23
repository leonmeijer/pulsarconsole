"""API Token repository for database operations."""

from datetime import datetime, timezone
from uuid import UUID

from app.core.database import GraphSession
from app.models.api_token import ApiToken
from app.repositories.base import BaseRepository


class ApiTokenRepository(BaseRepository[ApiToken]):
    """Repository for ApiToken model operations."""

    def __init__(self, session: GraphSession) -> None:
        super().__init__(ApiToken, session)

    async def get_by_token_hash(self, token_hash: str) -> ApiToken | None:
        return self.first(token_hash=token_hash)

    async def get_valid_token(self, token_hash: str) -> ApiToken | None:
        row = await self.get_by_token_hash(token_hash)
        return row if row and row.is_valid else None

    async def get_user_tokens(self, user_id: UUID, include_revoked: bool = False) -> list[ApiToken]:
        return [t for t in self.find(user_id=user_id) if include_revoked or not t.is_revoked]

    async def revoke(self, token_id: UUID) -> ApiToken | None:
        """Revoke an API token."""
        return await self.update(token_id, is_revoked=True)

    async def revoke_all_for_user(self, user_id: UUID) -> int:
        rows = self.find(user_id=user_id, is_revoked=False)
        for row in rows:
            row.is_revoked = True
        return len(rows)

    async def update_last_used(self, token_id: UUID) -> ApiToken | None:
        """Update the last used timestamp for a token."""
        return await self.update(token_id, last_used_at=datetime.now(timezone.utc))

    async def get_by_prefix(self, user_id: UUID, token_prefix: str) -> list[ApiToken]:
        return self.find(user_id=user_id, token_prefix=token_prefix)
