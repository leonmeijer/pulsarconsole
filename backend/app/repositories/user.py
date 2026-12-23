"""User repository for database operations."""

from datetime import datetime, timezone
from uuid import UUID

from app.core.database import GraphSession
from app.models.user import User
from app.repositories.base import BaseRepository
from app.repositories.user_role import UserRoleRepository


class UserRepository(BaseRepository[User]):
    """Repository for User model operations."""

    def __init__(self, session: GraphSession) -> None:
        super().__init__(User, session)

    async def get_by_email(self, email: str) -> User | None:
        return self.first(email=email)

    async def get_by_subject_and_issuer(self, subject: str, issuer: str) -> User | None:
        return self.first(subject=subject, issuer=issuer)

    async def get_with_roles(self, user_id: UUID) -> User | None:
        user = await self.get_by_id(user_id)
        if user:
            user.user_roles = await UserRoleRepository(self.session).get_user_roles(user_id)
        return user

    async def get_active_users(self, skip: int = 0, limit: int = 100) -> list[User]:
        from app.config import settings

        return [
            u
            for u in self.find(is_active=True)
            if not settings.oidc_enabled or u.email != "system@localhost"
        ][skip : skip + limit]

    async def update_last_login(self, user_id: UUID) -> User | None:
        """Update user's last login timestamp."""
        return await self.update(user_id, last_login_at=datetime.now(timezone.utc))

    async def deactivate(self, user_id: UUID) -> User | None:
        """Deactivate a user."""
        return await self.update(user_id, is_active=False)

    async def activate(self, user_id: UUID) -> User | None:
        """Activate a user."""
        return await self.update(user_id, is_active=True)

    async def set_global_admin(self, user_id: UUID, is_admin: bool = True) -> User | None:
        """Set or remove global admin status for a user."""
        return await self.update(user_id, is_global_admin=is_admin)

    async def count_all(self) -> int:
        return await self.count()

    async def find_or_create_from_oidc(
        self,
        subject: str,
        issuer: str,
        email: str,
        display_name: str | None = None,
        avatar_url: str | None = None,
    ) -> tuple[User, bool, bool]:
        """
        Find or create a user from OIDC claims.

        The first user to sign in is automatically assigned the superuser role
        for all environments. Subsequent users start with no roles and need
        to be assigned by an admin.

        Returns:
            Tuple of (user, created, is_first_user) where:
            - created is True if a new user was created
            - is_first_user is True if this was the first user in the system
        """
        user = await self.get_by_subject_and_issuer(subject, issuer)
        if user:
            # Update user info from OIDC
            user.email = email
            if display_name:
                user.display_name = display_name
            if avatar_url:
                user.avatar_url = avatar_url
            user.last_login_at = datetime.now(timezone.utc)
            await self.session.flush()
            return user, False, False

        # Check if this is the first user in the system (excluding dev SYSTEM user)
        # We check for any user that is not the system user
        real_user_count = sum(u.email != "system@localhost" for u in self.find())
        is_first_user = real_user_count == 0

        # Create new user - first user becomes global admin
        user = await self.create(
            subject=subject,
            issuer=issuer,
            email=email,
            display_name=display_name,
            avatar_url=avatar_url,
            last_login_at=datetime.now(timezone.utc),
            is_global_admin=is_first_user,
        )
        return user, True, is_first_user
