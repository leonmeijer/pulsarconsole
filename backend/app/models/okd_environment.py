"""Lifecycle records for preview environments from Backoffice."""

from enum import StrEnum
from uuid import UUID

from app.models.base import BaseModel


class OKDEnvironmentType(StrEnum):
    demo = "demo"
    customer = "customer"
    dev_test = "dev-test"


class OKDEnvironmentStatus(StrEnum):
    pending = "pending"
    provisioning = "provisioning"
    ready = "ready"
    failed = "failed"
    deleting = "deleting"


class OKDEnvironment(BaseModel):
    name: str
    env_type: OKDEnvironmentType
    status: OKDEnvironmentStatus
    pipeline_id: int | None = None
    pipeline_url: str | None = None
    error_message: str | None = None
    created_by_id: UUID | None = None
