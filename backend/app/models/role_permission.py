"""Role-Permission mapping model for RBAC."""

import uuid

from app.models.base import BaseModel


class RolePermission(BaseModel):
    """Maps roles to permissions with optional resource patterns."""

    role_id: uuid.UUID
    permission_id: uuid.UUID
    resource_pattern: str | None = None

    def __repr__(self) -> str:
        return f"<RolePermission(role_id='{self.role_id}', permission_id='{self.permission_id}', pattern='{self.resource_pattern}')>"

    def matches_resource(self, resource_path: str) -> bool:
        """
        Check if this permission applies to the given resource path.

        Args:
            resource_path: Full resource path like "public/default/my-topic"

        Returns:
            True if the permission applies to this resource
        """
        if self.resource_pattern is None:
            return True
        pattern = self.resource_pattern
        if pattern == resource_path:
            return True
        if pattern.endswith("/*"):
            prefix = pattern[:-2]
            return resource_path.startswith(prefix + "/") or resource_path == prefix
        if pattern.endswith("/**"):
            prefix = pattern[:-3]
            return resource_path.startswith(prefix)
        if "*" in pattern:
            import fnmatch

            return fnmatch.fnmatch(resource_path, pattern)
        return False
