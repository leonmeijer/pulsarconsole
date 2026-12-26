"""Read the pinned contract for this broker. Never fetch schemas from remote URLs."""

import json
from pathlib import Path
from typing import Literal

from fastapi import HTTPException
from pydantic import BaseModel, Field

from app.config import settings


class Reader(BaseModel):
    name: str
    module: str
    required: bool
    observation: Literal["durable", "temporary", "historical"] | None = None
    deadLetterTopic: str | None = None


class Quarantined(BaseModel):
    topicSha256: str | None = Field(default=None, pattern="^[0-9a-f]{64}$")
    inventoryHttpStatus: int | None = None
    topic: str
    reason: str


class Recovery(BaseModel):
    source: str
    status: str
    reviewSubscription: str


class Route(BaseModel):
    inventoryHttpStatus: int | None = None
    registration: Literal["observed", "bootstrap", "recovery"] | None = None
    inventoryStatus: Literal["observed", "unreadable"] | None = None
    deadLetterFor: list[str] = Field(default_factory=list)
    recovery: Recovery | None = None
    id: str
    topic: str = Field(pattern=r"^persistent://[a-zA-Z0-9._-]+/[a-zA-Z0-9._-]+/[a-zA-Z0-9._-]+$")
    owner: str
    producers: list[str]
    subscriptions: list[Reader]
    review: str | None = None
    schemaId: str | None = None


class Catalog(BaseModel):
    version: str
    digest: str = Field(pattern="^[0-9a-f]{64}$")
    environment: str
    tenant: str | None = None
    adminUrl: str
    preview: bool
    inventoryAt: str | None = None
    tenants: list[str] = Field(default_factory=list)
    namespaces: list[str] = Field(default_factory=list)
    quarantine: list[Quarantined] = Field(default_factory=list)
    topics: list[Route]
    schemas: dict[str, dict]


def read_catalog(admin_url: str) -> Catalog | None:
    if not settings.event_catalog_path:
        return None
    try:
        with Path(settings.event_catalog_path).open("rb") as file:
            body = file.read(1_048_577)
        if len(body) > 1_048_576:
            raise ValueError("Catalog exceeds mount limit")
        catalog = Catalog.model_validate_json(body)
        expected = settings.event_catalog_environment
        if (catalog.tenant or expected) and catalog.environment != expected:
            raise ValueError("Catalog belongs to a different tenant environment")
        if catalog.preview or len({r.topic for r in catalog.topics}) != len(catalog.topics):
            raise ValueError("Invalid catalog")
        if any(r.registration and r.schemaId for r in catalog.topics):
            raise ValueError("Inventory cannot supply a message schema")
        if any(r.schemaId and r.schemaId not in catalog.schemas for r in catalog.topics):
            raise ValueError("Unresolved schema")
    except (OSError, ValueError) as exc:
        raise HTTPException(503, "Event catalog unavailable or invalid.") from exc
    return catalog if catalog.adminUrl.rstrip("/") == admin_url.rstrip("/") else None


def contract_schema(admin_url: str, path: str) -> str | None:
    catalog = read_catalog(admin_url)
    if catalog:
        for route in catalog.topics:
            if route.topic == f"persistent://{path}" and route.schemaId:
                return json.dumps(catalog.schemas[route.schemaId], sort_keys=True)
    return None
