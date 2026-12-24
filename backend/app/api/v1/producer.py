"""Compose messages for an existing persistent topic in the active environment."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException

from app.api.deps import AuditSvc, CurrentApprovedUser, DbSession, PulsarClient, RequestInfo
from app.core.logging import get_logger
from app.models.audit import ResourceType
from app.models.permission import PermissionAction, ResourceLevel
from app.repositories.environment import EnvironmentRepository
from app.repositories.user_role import UserRoleRepository
from app.services.message_producer import (
    DraftRequest,
    Message,
    TopicSchema,
    generate_draft,
    publish,
    read_schema,
    topic_path,
    validate_message,
)

router = APIRouter(prefix="/compose")
logger = get_logger(__name__)


async def authorize_topic(
    tenant: str,
    namespace: str,
    topic: str,
    user: CurrentApprovedUser,
    db: DbSession,
    pulsar: PulsarClient,
) -> str:
    path = topic_path(tenant, namespace, topic)
    env = await EnvironmentRepository(db).get_by_id(UUID(str(pulsar.environment_id)))
    if not env or not env.is_active:
        raise HTTPException(409, "Select an active environment.")
    if env.rbac_enabled and not user.is_global_admin:
        roles = UserRoleRepository(db)
        if not await roles.has_role_by_name(
            user.id, env.id, "superuser"
        ) and not await roles.check_permission(
            user.id,
            env.id,
            PermissionAction.produce,
            ResourceLevel.topic,
            f"{tenant}/{namespace}/{topic}",
        ):
            raise HTTPException(403, "Produce permission is required for this topic.")
    return path


Topic = Annotated[str, Depends(authorize_topic, scope="function")]


@router.get("")
async def composer(path: Topic, pulsar: PulsarClient) -> TopicSchema:
    return await read_schema(pulsar, path)


@router.post("/validate")
async def validate(path: Topic, pulsar: PulsarClient, data: Message) -> dict[str, int]:
    size = await validate_message(await read_schema(pulsar, path), data)
    return {"size": size}


@router.post("/draft")
async def draft(path: Topic, pulsar: PulsarClient, data: DraftRequest) -> dict[str, str]:
    return {"payload": await generate_draft(await read_schema(pulsar, path), data)}


@router.post("/publish")
async def send(
    path: Topic,
    pulsar: PulsarClient,
    data: Message,
    audit: AuditSvc,
    request_info: RequestInfo,
) -> dict[str, str]:
    info = await read_schema(pulsar, path)
    size = await validate_message(info, data)
    message_id = await publish(pulsar, path, info, data)
    try:
        await audit.log_create(
            resource_type=ResourceType.MESSAGE,
            resource_id=path,
            details={
                "message_id": message_id,
                "input_bytes": size,
                "schema": info.type,
                "version": info.version,
            },
            **request_info,
        )
    except Exception:
        # Never suggest retrying a message Pulsar already accepted.
        logger.error("Could not audit acknowledged message", message_id=message_id)
    return {"message_id": message_id}
