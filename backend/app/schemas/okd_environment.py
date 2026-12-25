"""Pydantic schemas for OKD preview environment management."""

import re
from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, field_validator

from app.models.okd_environment import OKDEnvironmentStatus, OKDEnvironmentType

_NAME_RE = re.compile(r"^[a-z][a-z0-9-]{2,28}[a-z0-9]$")
_PROTECTED = {"demo20260225", "indentia-argocd"}


class OKDEnvironmentCreate(BaseModel):
    name: str
    env_type: OKDEnvironmentType = OKDEnvironmentType.demo

    @field_validator("name")
    @classmethod
    def validate_name(cls, v: str) -> str:
        v = v.strip().lower()
        if not _NAME_RE.match(v):
            raise ValueError(
                "Naam moet 4-30 tekens zijn: a-z, 0-9, koppelteken. "
                "Moet beginnen en eindigen met letter of cijfer."
            )
        if v in _PROTECTED:
            raise ValueError(f"'{v}' is een beschermde naam")
        return v


class OKDEnvironmentCreatedBy(BaseModel):
    id: UUID
    email: str
    display_name: str | None = None

    model_config = {"from_attributes": True}


class OKDEnvironmentResponse(BaseModel):
    id: UUID
    name: str
    env_type: OKDEnvironmentType
    status: OKDEnvironmentStatus
    pipeline_id: int | None
    pipeline_url: str | None
    error_message: str | None
    created_by: OKDEnvironmentCreatedBy | None
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


class OKDEnvironmentListResponse(BaseModel):
    items: list[OKDEnvironmentResponse]
    total: int


class OKDEnvironmentStatusResponse(BaseModel):
    name: str
    status: OKDEnvironmentStatus
    pipeline_id: int | None
    pipeline_url: str | None
    pipeline_status: str | None  # raw GitLab pipeline status
    error_message: str | None
