"""Permission repository for database operations."""

from uuid import UUID

from app.core.database import GraphSession
from app.models.permission import Permission, PermissionAction, ResourceLevel
from app.models.role_permission import RolePermission
from app.repositories.base import BaseRepository


class PermissionRepository(BaseRepository[Permission]):
    """Repository for Permission model operations."""

    def __init__(self, session: GraphSession) -> None:
        super().__init__(Permission, session)

    async def get_by_action_and_level(
        self, action: PermissionAction, resource_level: ResourceLevel
    ) -> Permission | None:
        return self.first(action=action, resource_level=resource_level)

    async def get_by_action(self, action: PermissionAction) -> list[Permission]:
        return self.find(action=action)

    async def get_by_resource_level(self, resource_level: ResourceLevel) -> list[Permission]:
        return self.find(resource_level=resource_level)

    async def get_all_grouped_by_action(self) -> dict[str, list[Permission]]:
        grouped: dict[str, list[Permission]] = {}
        for p in self.find():
            grouped.setdefault(p.action.value, []).append(p)
        return grouped


class RolePermissionRepository(BaseRepository[RolePermission]):
    """Repository for RolePermission model operations."""

    def __init__(self, session: GraphSession) -> None:
        super().__init__(RolePermission, session)

    async def get_for_role(self, role_id: UUID) -> list[RolePermission]:
        return self.find(role_id=role_id)

    async def add_permission_to_role(
        self, role_id: UUID, permission_id: UUID, resource_pattern: str | None = None
    ) -> RolePermission:
        """Add a permission to a role with optional resource pattern."""
        return await self.create(
            role_id=role_id, permission_id=permission_id, resource_pattern=resource_pattern
        )

    async def remove_permission_from_role(
        self, role_id: UUID, permission_id: UUID, resource_pattern: str | None = None
    ) -> bool:
        row = self.first(
            role_id=role_id, permission_id=permission_id, resource_pattern=resource_pattern
        )
        return await self.delete(row.id) if row else False

    async def check_permission(
        self,
        role_id: UUID,
        action: PermissionAction,
        resource_level: ResourceLevel,
        resource_path: str | None = None,
    ) -> bool:
        permission = self.session.first(Permission, action=action, resource_level=resource_level)
        return permission is not None and any(
            resource_path is None or rp.matches_resource(resource_path)
            for rp in self.find(role_id=role_id, permission_id=permission.id)
        )
