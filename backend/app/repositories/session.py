"""Session repository for database operations."""

from uuid import UUID

from app.core.database import GraphSession
from app.models.session import Session
from app.repositories.base import BaseRepository


class SessionRepository(BaseRepository[Session]):
    """Repository for Session model operations."""

    def __init__(self, session: GraphSession) -> None:
        super().__init__(Session, session)

    async def get_by_access_token_hash(self, token_hash: str) -> Session | None:
        return self.first(access_token_hash=token_hash)

    async def get_valid_session(self, token_hash: str) -> Session | None:
        row = await self.get_by_access_token_hash(token_hash)
        return row if row and row.is_valid else None

    async def get_user_sessions(
        self, user_id: UUID, include_expired: bool = False
    ) -> list[Session]:
        return [s for s in self.find(user_id=user_id) if include_expired or s.is_valid]

    async def revoke(self, session_id: UUID) -> Session | None:
        """Revoke a session."""
        return await self.update(session_id, is_revoked=True)

    async def revoke_all_for_user(self, user_id: UUID) -> int:
        rows = self.find(user_id=user_id, is_revoked=False)
        for row in rows:
            row.is_revoked = True
        return len(rows)

    async def revoke_others_for_user(self, user_id: UUID, current_token_hash: str) -> int:
        rows = [
            r
            for r in self.find(user_id=user_id, is_revoked=False)
            if r.access_token_hash != current_token_hash
        ]
        for row in rows:
            row.is_revoked = True
        return len(rows)

    async def cleanup_expired(self) -> int:
        return await self.session.remove([s for s in self.find() if s.is_expired])

    async def cleanup_revoked(self) -> int:
        return await self.session.remove(self.find(is_revoked=True))
