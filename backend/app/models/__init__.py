"""Console graph resources."""

from app.models.api_token import ApiToken
from app.models.audit import AuditEvent
from app.models.base import BaseModel
from app.models.environment import AuthMode, Environment, OIDCMode, RBACSyncMode
from app.models.notification import Notification, NotificationSeverity, NotificationType
from app.models.notification_channel import ChannelType, NotificationChannel
from app.models.notification_delivery import DeliveryStatus, NotificationDelivery
from app.models.oidc_provider import OIDCProvider
from app.models.permission import Permission, PermissionAction, ResourceLevel
from app.models.role import Role
from app.models.role_permission import RolePermission
from app.models.session import Session
from app.models.stats import Aggregation, BrokerStats, SubscriptionStats, TopicStats

# Auth & RBAC models
from app.models.user import User
from app.models.user_role import UserRole

__all__ = [
    # Base
    "BaseModel",
    # Environment
    "Environment",
    "AuthMode",
    "OIDCMode",
    "RBACSyncMode",
    # Audit
    "AuditEvent",
    # Stats
    "TopicStats",
    "SubscriptionStats",
    "BrokerStats",
    "Aggregation",
    # Auth & RBAC
    "User",
    "Session",
    "Role",
    "Permission",
    "PermissionAction",
    "ResourceLevel",
    "RolePermission",
    "UserRole",
    "ApiToken",
    "OIDCProvider",
    # Notifications
    "Notification",
    "NotificationType",
    "NotificationSeverity",
    "NotificationChannel",
    "ChannelType",
    "NotificationDelivery",
    "DeliveryStatus",
]
