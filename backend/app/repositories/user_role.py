"""User-Role repository for database operations."""

from uuid import UUID

from app.core.database import GraphSession
from app.models.permission import PermissionAction, ResourceLevel
from app.models.role import Role
from app.models.user_role import UserRole
from app.repositories.base import BaseRepository
from app.repositories.permission import RolePermissionRepository


class UserRoleRepository(BaseRepository[UserRole]):
    """Repository for UserRole model operations."""

    def __init__(self, session: GraphSession) -> None:
        super().__init__(UserRole, session)

    async def get_user_roles(self, user_id: UUID) -> list[UserRole]:
        rows = self.find(user_id=user_id)
        for row in rows:
            row.role = self.session.get(Role, row.role_id)
        return rows

    async def get_user_roles_for_environment(
        self, user_id: UUID, environment_id: UUID
    ) -> list[UserRole]:
        return [
            r
            for r in await self.get_user_roles(user_id)
            if r.role and r.role.environment_id == environment_id
        ]

    async def get_role_users(self, role_id: UUID) -> list[UserRole]:
        return self.find(role_id=role_id)

    async def assign_role(
        self, user_id: UUID, role_id: UUID, assigned_by: UUID | None = None
    ) -> UserRole:
        """Assign a role to a user."""
        return await self.create(user_id=user_id, role_id=role_id, assigned_by=assigned_by)

    async def remove_role(self, user_id: UUID, role_id: UUID) -> bool:
        row = self.first(user_id=user_id, role_id=role_id)
        return await self.delete(row.id) if row else False

    async def has_role(self, user_id: UUID, role_id: UUID) -> bool:
        return self.first(user_id=user_id, role_id=role_id) is not None

    async def has_role_by_name(self, user_id: UUID, environment_id: UUID, role_name: str) -> bool:
        return any(
            r.role and r.role.name == role_name
            for r in await self.get_user_roles_for_environment(user_id, environment_id)
        )

    async def has_role_by_name_any_environment(self, user_id: UUID, role_name: str) -> bool:
        return any(r.role and r.role.name == role_name for r in await self.get_user_roles(user_id))

    async def check_permission(
        self,
        user_id: UUID,
        environment_id: UUID,
        action: PermissionAction,
        resource_level: ResourceLevel,
        resource_path: str | None = None,
    ) -> bool:
        permissions = RolePermissionRepository(self.session)
        for r in await self.get_user_roles_for_environment(user_id, environment_id):
            if await permissions.check_permission(r.role_id, action, resource_level, resource_path):
                return True
        return False
