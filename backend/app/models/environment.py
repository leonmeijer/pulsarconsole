"""Environment configuration model."""

import enum
import uuid

from app.models.base import BaseModel


class AuthMode(str, enum.Enum):
    """Authentication mode for Pulsar cluster."""

    none = "none"
    token = "token"
    oidc = "oidc"
    tls = "tls"


class OIDCMode(str, enum.Enum):
    """OIDC operation mode."""

    none = "none"
    console_only = "console_only"
    passthrough = "passthrough"


class RBACSyncMode(str, enum.Enum):
    """RBAC synchronization mode."""

    console_only = "console_only"
    sync_to_pulsar = "sync_to_pulsar"
    read_from_pulsar = "read_from_pulsar"


class Environment(BaseModel):
    """Environment configuration for Pulsar cluster connection."""

    name: str
    admin_url: str
    auth_mode: AuthMode = AuthMode.none
    token_encrypted: str | None = None
    ca_bundle_ref: str | None = None
    is_active: bool = False
    rbac_enabled: bool = False
    oidc_mode: OIDCMode = OIDCMode.none
    rbac_sync_mode: RBACSyncMode = RBACSyncMode.console_only
    service_account_token_encrypted: str | None = None
    pulsar_token_secret_key_encrypted: str | None = None
    superuser_token_encrypted: str | None = None
    is_shared: bool = True
    created_by_id: uuid.UUID | None = None

    def __repr__(self) -> str:
        return f"<Environment(name='{self.name}', admin_url='{self.admin_url}')>"
