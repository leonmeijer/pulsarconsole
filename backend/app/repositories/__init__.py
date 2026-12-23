"""Repository layer for data access."""

from app.repositories.api_token import ApiTokenRepository
from app.repositories.audit import AuditRepository
from app.repositories.base import BaseRepository
from app.repositories.environment import EnvironmentRepository
from app.repositories.oidc_provider import OIDCProviderRepository
from app.repositories.permission import PermissionRepository, RolePermissionRepository
from app.repositories.role import RoleRepository
from app.repositories.session import SessionRepository
from app.repositories.stats import (
    AggregationRepository,
    BrokerStatsRepository,
    SubscriptionStatsRepository,
    TopicStatsRepository,
)

# Auth & RBAC repositories
from app.repositories.user import UserRepository
from app.repositories.user_role import UserRoleRepository

__all__ = [
    "BaseRepository",
    "EnvironmentRepository",
    "AuditRepository",
    "TopicStatsRepository",
    "SubscriptionStatsRepository",
    "BrokerStatsRepository",
    "AggregationRepository",
    # Auth & RBAC
    "UserRepository",
    "SessionRepository",
    "RoleRepository",
    "PermissionRepository",
    "RolePermissionRepository",
    "UserRoleRepository",
    "ApiTokenRepository",
    "OIDCProviderRepository",
]
