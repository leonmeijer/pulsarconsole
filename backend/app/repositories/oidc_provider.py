"""OIDC Provider repository for database operations."""

from uuid import UUID

from app.core.database import GraphSession
from app.models.oidc_provider import OIDCProvider
from app.repositories.base import BaseRepository


class OIDCProviderRepository(BaseRepository[OIDCProvider]):
    """Repository for OIDCProvider model operations."""

    def __init__(self, session: GraphSession) -> None:
        super().__init__(OIDCProvider, session)

    async def get_for_environment(self, environment_id: UUID) -> OIDCProvider | None:
        return self.first(environment_id=environment_id)

    async def get_enabled_providers(self) -> list[OIDCProvider]:
        return self.find(is_enabled=True)

    async def enable(self, provider_id: UUID) -> OIDCProvider | None:
        """Enable an OIDC provider."""
        return await self.update(provider_id, is_enabled=True)

    async def disable(self, provider_id: UUID) -> OIDCProvider | None:
        """Disable an OIDC provider."""
        return await self.update(provider_id, is_enabled=False)

    async def update_client_secret(
        self, provider_id: UUID, client_secret_encrypted: str
    ) -> OIDCProvider | None:
        """Update the encrypted client secret."""
        return await self.update(provider_id, client_secret_encrypted=client_secret_encrypted)
