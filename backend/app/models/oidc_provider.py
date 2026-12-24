"""OIDC Provider model for environment authentication."""

import uuid

from pydantic import Field

from app.models.base import BaseModel


class OIDCProvider(BaseModel):
    """OIDC Provider configuration for an environment."""

    environment_id: uuid.UUID
    issuer_url: str
    client_id: str
    client_secret_encrypted: str | None = None
    use_pkce: bool = True
    scopes: list[str] = Field(default_factory=lambda: ["openid", "profile", "email"])
    role_claim: str = "groups"
    auto_create_users: bool = True
    default_role_name: str | None = None
    group_role_mappings: dict[str, str] | None = None
    admin_groups: list[str] | None = None
    sync_roles_on_login: bool = True
    is_enabled: bool = True

    def __repr__(self) -> str:
        return f"<OIDCProvider(environment_id='{self.environment_id}', issuer='{self.issuer_url}')>"
