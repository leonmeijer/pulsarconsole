"""Pulsar 5 logical topics have their own API, independent of persistent topics."""

import asyncio
import re
from typing import Annotated, Literal
from urllib.parse import quote

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field

from app.api.deps import AuditSvc, CurrentApprovedUser, DbSession, PulsarClient, RequestInfo
from app.api.v1.producer import check_access
from app.models.audit import ResourceType
from app.models.permission import PermissionAction
from app.services.topic import TOPIC_NAME_PATTERN

router = APIRouter(
    prefix="/tenants/{tenant}/namespaces/{namespace}/scalable-topics", tags=["Scalable topics"]
)


class CreateScalableTopic(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=1, max_length=128)
    initial_segments: int = Field(default=1, ge=1, le=65536, strict=True)
    properties: dict[
        Annotated[str, Field(min_length=1, max_length=128, pattern=r"^[^=]+$")],
        Annotated[str, Field(min_length=1, max_length=1024)],
    ] = Field(default_factory=dict, max_length=64)


class CreateSubscription(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(pattern=r"^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,127}$")
    type: Literal["STREAM", "QUEUE"]


@router.get("")
async def list_scalable_topics(
    tenant: str,
    namespace: str,
    user: CurrentApprovedUser,
    db: DbSession,
    pulsar: PulsarClient,
    properties: Annotated[list[str] | None, Query(alias="property", max_length=64)] = None,
) -> list[str] | None:
    path = await check_access(PermissionAction.read, tenant, namespace, "*", user, db, pulsar)
    if any(not re.fullmatch(r"[^=]{1,128}=.{1,1024}", p) for p in properties or []):
        raise HTTPException(422, "Each property must be a key=value pair.")
    return await pulsar.list_scalable_topics(path.rsplit("/", 1)[0], properties or [])


@router.post("", status_code=201)
async def create_scalable_topic(
    tenant: str,
    namespace: str,
    data: CreateScalableTopic,
    user: CurrentApprovedUser,
    db: DbSession,
    pulsar: PulsarClient,
    audit: AuditSvc,
    request_info: RequestInfo,
) -> dict[str, str]:
    if not TOPIC_NAME_PATTERN.fullmatch(data.name) or re.search(r"-partition-\d+$", data.name):
        raise HTTPException(422, "Invalid scalable topic name.")
    path = await check_access(
        PermissionAction.write, tenant, namespace, data.name, user, db, pulsar
    )
    await pulsar.create_scalable_topic(path, data.initial_segments, data.properties)
    full_name = f"topic://{tenant}/{namespace}/{data.name}"
    await audit.log_create(
        ResourceType.TOPIC,
        full_name,
        details={"initial_segments": data.initial_segments},
        **request_info,
    )
    return {"full_name": full_name}


@router.get("/{topic}")
async def scalable_topic(
    tenant: str,
    namespace: str,
    topic: str,
    user: CurrentApprovedUser,
    db: DbSession,
    pulsar: PulsarClient,
) -> dict:
    path = await check_access(PermissionAction.read, tenant, namespace, topic, user, db, pulsar)
    metadata, stats = await asyncio.gather(
        pulsar.get_scalable_topic(path), pulsar.get_scalable_topic(path, stats=True)
    )
    return {
        "properties": metadata.get("properties", {}),
        "controller": stats.get("controllerBroker"),
        "auto_scale": stats["autoScale"],
        "last_operation": stats["layout"].get("lastOperation"),
        "segments": stats["layout"]["segments"],
        "incoming": stats["msgRateIn"],
        "outgoing": stats["msgRateOut"],
        "storage": stats["storageSize"],
        "subscriptions": {
            name: {
                "type": sub["type"],
                "backlog": sub["msgBacklog"],
                "consumers": sum(c.get("connected") is True for c in sub["consumers"]),
                "uncovered": sub.get("uncoveredSegmentIds", []),
            }
            for name, sub in stats["subscriptions"].items()
        },
    }


@router.post("/{topic}/subscriptions", status_code=204)
async def create_subscription(
    tenant: str,
    namespace: str,
    topic: str,
    data: CreateSubscription,
    user: CurrentApprovedUser,
    db: DbSession,
    pulsar: PulsarClient,
    audit: AuditSvc,
    request_info: RequestInfo,
) -> None:
    path = await check_access(PermissionAction.consume, tenant, namespace, topic, user, db, pulsar)
    await pulsar.create_scalable_subscription(path, quote(data.name, safe=""), data.type)
    await audit.log_create(
        ResourceType.SUBSCRIPTION,
        f"topic://{tenant}/{namespace}/{topic}",
        details={"subscription": data.name, "type": data.type},
        **request_info,
    )
