"""Application configuration management using Pydantic Settings."""

import json
import os
import subprocess
from functools import lru_cache
from typing import Literal

from dotenv import load_dotenv
from pydantic import Field, computed_field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

load_dotenv()


class Settings(BaseSettings):
    """Application settings loaded from environment variables."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    # -------------------------------------------------------------------------
    # Application Settings
    # -------------------------------------------------------------------------
    app_name: str = Field(default="pulsar-manager-api")
    app_env: Literal["development", "staging", "production"] = Field(default="development")
    debug: bool = Field(default=False)
    log_level: str = Field(default="INFO")

    # -------------------------------------------------------------------------
    # Server Settings
    # -------------------------------------------------------------------------
    host: str = Field(default="0.0.0.0")
    port: int = Field(default=8000)
    workers: int = Field(default=1, ge=1, le=1)

    # -------------------------------------------------------------------------
    # IndentiaDB Community Edition
    indentiadb_url: str = "http://127.0.0.1:7001"
    indentiadb_token: str | None = Field(default=None, repr=False)
    indentiadb_import_id: str | None = Field(default=None, pattern=r"^[a-f0-9-]{36}$")
    indentiadb_namespace: str = Field(default="pulsar-console", pattern=r"^[a-zA-Z0-9_-]{1,64}$")
    iri_base: str = Field(default="https://id.indentia.ai/",pattern=r"^https://[a-z0-9.-]+/(?:[a-z0-9-]+/)*$")
    indentia_tenant_slug: str | None = None
    indentiadb_timeout: float = Field(default=30.0, gt=0)

    # Optional event contracts and Backoffice preview provisioning.
    event_catalog_path: str | None = None
    event_catalog_environment: str | None = None
    event_catalog_project: str | None = Field(default=None, pattern=r"^[a-zA-Z0-9_-]+(/[a-zA-Z0-9_-]+)+$")
    gitlab_url: str | None = None
    gitlab_token: str | None = Field(default=None, repr=False)
    gitlab_gitops_project_id: str | None = None

    # In-process cache
    # -------------------------------------------------------------------------
    cache_ttl_seconds: int = Field(default=60)

    # -------------------------------------------------------------------------
    # Pulsar Cluster (Default Environment)
    # -------------------------------------------------------------------------
    # These settings are used to auto-provision a default environment on startup
    # if no environments exist in the database yet.
    pulsar_admin_url: str = Field(default="http://localhost:8080")
    pulsar_service_url: str = Field(default="pulsar://localhost:6650")
    pulsar_cluster: str = Field(default="standalone")
    pulsar_auth_token: str | None = Field(default=None)
    pulsar_tls_enabled: bool = Field(default=False)
    pulsar_tls_allow_insecure: bool = Field(default=True)
    # Auto-provision default environment from these settings on startup
    pulsar_auto_provision: bool = Field(default=True)

    # Pulsar OAuth2 (Machine-to-Machine)
    pulsar_auth_enabled: bool = Field(default=False)
    pulsar_oauth_issuer_url: str | None = Field(default=None)
    pulsar_oauth_client_id: str | None = Field(default=None)
    pulsar_oauth_client_secret: str | None = Field(default=None)
    pulsar_oauth_audience: str | None = Field(default=None)

    # Connection settings
    pulsar_connect_timeout: int = Field(default=10)
    pulsar_read_timeout: int = Field(default=30)
    pulsar_max_retries: int = Field(default=3)

    # -------------------------------------------------------------------------
    # Stats collection intervals (seconds)
    stats_collection_interval: int = Field(default=30, gt=0)
    broker_stats_interval: int = Field(default=60, gt=0)
    aggregation_interval: int = Field(default=30, gt=0)
    cleanup_interval: int = Field(default=86400)

    # -------------------------------------------------------------------------
    # Security
    # -------------------------------------------------------------------------
    secret_key: str = Field(default="change-me-in-production")
    encryption_key: str = Field(default="change-me-in-production")

    # -------------------------------------------------------------------------
    # JWT authentication settings
    # -------------------------------------------------------------------------
    jwt_secret_key: str = Field(default="change-me-in-production-jwt")
    jwt_algorithm: str = Field(default="HS256")
    jwt_access_token_expire_minutes: int = Field(default=15)
    jwt_refresh_token_expire_days: int = Field(default=7)

    # -------------------------------------------------------------------------
    # OIDC (Optional - configured per environment)
    # -------------------------------------------------------------------------
    # Global OIDC settings (can be overridden per environment)
    # When OIDC is disabled, authentication is bypassed (dev mode)
    # When OIDC is enabled, users must authenticate via the configured provider
    oidc_enabled: bool = Field(default=False)
    oidc_issuer_url: str | None = Field(default=None)
    oidc_client_id: str | None = Field(default=None)
    oidc_client_secret: str | None = Field(default=None)  # Optional when using PKCE
    oidc_use_pkce: bool = Field(default=True)  # Use PKCE by default (recommended)
    # Comma-separated OIDC scopes (default: "openid,profile,email")
    # Add "groups" when using group-based role mapping
    oidc_scopes: str | None = Field(default=None)

    # OIDC Group Mapping (Global defaults)
    # Claim name in OIDC token containing user groups (e.g., "groups", "roles")
    oidc_role_claim: str = Field(default="groups")
    oidc_zitadel_org_id: str | None = None
    # Comma-separated list of OIDC groups that grant global admin access
    # e.g., "admins,superusers,pulsar-admins"
    oidc_admin_groups: str | None = Field(default=None)
    # Whether to sync roles from OIDC groups on every login (removes roles not in groups)
    oidc_sync_roles_on_login: bool = Field(default=True)
    # JSON mapping of OIDC group names to role names (applied to all environments)
    # e.g., '{"developers":"operator","viewers":"viewer","admins":"superuser"}'
    oidc_group_role_mappings: str | None = Field(default=None)
    # Default role to assign to any authenticated OIDC user (e.g., "viewer")
    oidc_default_role: str | None = Field(default=None)

    # -------------------------------------------------------------------------
    # Session Settings
    # -------------------------------------------------------------------------
    session_cookie_name: str = Field(default="pulsar_console_session")
    session_cookie_secure: bool = Field(default=True)
    session_cookie_httponly: bool = Field(default=True)
    session_cookie_samesite: Literal["lax", "strict", "none"] = Field(default="lax")

    # -------------------------------------------------------------------------
    # Message Browsing Limits
    # -------------------------------------------------------------------------
    max_messages_per_request: int = Field(default=100)
    max_message_payload_size: int = Field(default=1048576)  # 1MB
    browse_rate_limit_per_minute: int = Field(default=10)

    # -------------------------------------------------------------------------
    # CORS Settings
    # -------------------------------------------------------------------------
    cors_origins: str = Field(default="http://localhost:5173,http://localhost:3000")
    cors_allow_credentials: bool = Field(default=True)

    # -------------------------------------------------------------------------
    # OpenTelemetry
    # -------------------------------------------------------------------------
    otel_enabled: bool = Field(default=False)
    otel_service_name: str = Field(default="pulsar-console-api")
    otel_exporter_otlp_endpoint: str = Field(default="http://localhost:4317")

    # -------------------------------------------------------------------------
    # Prometheus Metrics
    # -------------------------------------------------------------------------
    metrics_enabled: bool = Field(default=True)
    metrics_path: str = Field(default="/metrics")

    # -------------------------------------------------------------------------
    # Elastic APM
    # -------------------------------------------------------------------------
    elastic_apm_enabled: bool = Field(default=False)
    elastic_apm_server_url: str | None = Field(default=None)
    elastic_apm_secret_token: str | None = Field(default=None)
    elastic_apm_service_name: str = Field(default="pulsar-console-api")

    # -------------------------------------------------------------------------
    # Computed Properties
    # -------------------------------------------------------------------------
    @computed_field
    @property
    def cors_origins_list(self) -> list[str]:
        """Parse CORS origins from comma-separated string."""
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    @computed_field
    @property
    def is_development(self) -> bool:
        """Check if running in development mode."""
        return self.app_env == "development"

    @computed_field
    @property
    def is_production(self) -> bool:
        """Check if running in production mode."""
        return self.app_env == "production"

    @computed_field
    @property
    def oidc_scopes_list(self) -> list[str]:
        """Parse OIDC scopes from comma-separated string, with smart defaults."""
        if self.oidc_scopes:
            return [s.strip() for s in self.oidc_scopes.split(",") if s.strip()]
        # Default scopes — auto-include "groups" when group mappings or admin groups are configured
        scopes = ["openid", "profile", "email"]
        if self.oidc_admin_groups or self.oidc_group_role_mappings:
            scopes.append("groups")
        return scopes

    @computed_field
    @property
    def oidc_admin_groups_list(self) -> list[str]:
        """Parse OIDC admin groups from comma-separated string."""
        if not self.oidc_admin_groups:
            return []
        return [g.strip() for g in self.oidc_admin_groups.split(",") if g.strip()]

    @computed_field
    @property
    def oidc_group_role_mappings_dict(self) -> dict[str, str]:
        """Parse OIDC group-role mappings from JSON string."""
        if not self.oidc_group_role_mappings:
            return {}
        try:
            result = json.loads(self.oidc_group_role_mappings)
            if isinstance(result, dict):
                return {str(k): str(v) for k, v in result.items()}
        except (json.JSONDecodeError, TypeError):
            pass
        return {}

    @model_validator(mode="after")
    def resolve_bws_secrets(self) -> "Settings":
        """Resolve any values starting with bws:// using environment variables or BWS CLI."""
        for field_name, value in self.__dict__.items():
            if isinstance(value, str) and value.startswith("bws://"):
                # 1. Try environment variable with prefix (set by bws run)
                # We use the field name in uppercase as per standard env var conventions
                env_key = f"pulsar-console-react-{field_name.upper()}"
                env_value = os.environ.get(env_key)

                if env_value:
                    setattr(self, field_name, env_value)
                    continue

                # 2. Try environment variable without prefix (if bws run used non-prefixed keys)
                env_key_no_prefix = field_name.upper()
                env_value_no_prefix = os.environ.get(env_key_no_prefix)
                if env_value_no_prefix and not env_value_no_prefix.startswith("bws://"):
                    setattr(self, field_name, env_value_no_prefix)
                    continue

                # 3. Fallback: Call BWS CLI to fetch the secret by ID
                secret_id = value.replace("bws://", "")
                try:
                    # Note: This is slow and should be avoided in production by using 'bws run'
                    result = subprocess.run(
                        ["bws", "secret", "get", secret_id],
                        capture_output=True,
                        text=True,
                        check=True,
                        timeout=5,
                    )
                    secret_data = json.loads(result.stdout)
                    if "value" in secret_data:
                        setattr(self, field_name, secret_data["value"])
                except Exception:
                    # If resolution fails, the bws:// string remains
                    pass
        return self


@lru_cache
def get_settings() -> Settings:
    """Get cached application settings."""
    return Settings()


# Convenience export
settings = get_settings()
