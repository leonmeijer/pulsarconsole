"""Role repository for database operations."""

from uuid import UUID

from app.core.database import GraphSession
from app.models.role import Role
from app.models.role_permission import RolePermission
from app.repositories.base import BaseRepository


class RoleRepository(BaseRepository[Role]):
    """Repository for Role model operations."""

    def __init__(self, session: GraphSession) -> None:
        super().__init__(Role, session)

    async def get_by_name(self, environment_id: UUID, name: str) -> Role | None:
        return self.first(environment_id=environment_id, name=name)

    async def get_for_environment(
        self, environment_id: UUID, include_system: bool = True
    ) -> list[Role]:
        return [
            r for r in self.find(environment_id=environment_id) if include_system or not r.is_system
        ]

    async def get_with_permissions(self, role_id: UUID) -> Role | None:
        role = await self.get_by_id(role_id)
        if role:
            role.role_permissions = self.session.find(RolePermission, role_id=role_id)
        return role

    async def get_system_roles(self, environment_id: UUID) -> list[Role]:
        return self.find(environment_id=environment_id, is_system=True)

    async def delete_non_system(self, role_id: UUID) -> bool:
        """Delete a role if it's not a system role."""
        role = await self.get_by_id(role_id)
        if role is None:
            return False
        if role.is_system:
            return False  # Cannot delete system roles
        return await self.delete(role_id)

    async def create_system_role(
        self, environment_id: UUID, name: str, description: str | None = None
    ) -> Role:
        """Create a system role."""
        return await self.create(
            environment_id=environment_id, name=name, description=description, is_system=True
        )
