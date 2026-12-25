"""Compose messages for an existing persistent topic in the active environment."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException

from app.api.deps import AuditSvc, CurrentApprovedUser, DbSession, PulsarClient, RequestInfo
from app.core.logging import get_logger
from app.models.audit import ResourceType
from app.models.permission import PermissionAction, ResourceLevel
from app.repositories.environment import EnvironmentRepository
from app.repositories.topic_schema import TopicSchemas
from app.repositories.user_role import UserRoleRepository
from app.services.message_producer import (
    DraftRequest,
    Message,
    SchemaChange,
    SchemaDraftRequest,
    TopicSchema,
    check_json,
    generate_draft,
    generate_schema,
    publish,
    read_schema,
    topic_path,
    validate_message,
)

router = APIRouter(prefix="/compose")
logger = get_logger(__name__)


async def check_access(
    action: PermissionAction,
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
            action,
            ResourceLevel.topic,
            f"{tenant}/{namespace}/{topic}",
        ):
            raise HTTPException(
                403, f"{action.value.capitalize()} permission is required for this topic."
            )
    return path


async def authorize_topic(
    tenant: str,
    namespace: str,
    topic: str,
    user: CurrentApprovedUser,
    db: DbSession,
    pulsar: PulsarClient,
) -> str:
    return await check_access(PermissionAction.produce, tenant, namespace, topic, user, db, pulsar)


async def authorize_schema(
    tenant: str,
    namespace: str,
    topic: str,
    user: CurrentApprovedUser,
    db: DbSession,
    pulsar: PulsarClient,
) -> str:
    return await check_access(PermissionAction.write, tenant, namespace, topic, user, db, pulsar)


Topic = Annotated[str, Depends(authorize_topic, scope="function")]
WritableTopic = Annotated[str, Depends(authorize_schema, scope="function")]


@router.get("/schema")
async def schema_settings(path: WritableTopic, pulsar: PulsarClient, db: DbSession) -> TopicSchema:
    return await read_schema(pulsar, path, db)


async def editable_schema(
    path: str,
    pulsar: PulsarClient,
    db: DbSession,
    revision: str,
) -> TopicSchema:
    info = await read_schema(pulsar, path, db)
    if info.revision != revision:
        raise HTTPException(409, "The environment or schema changed. Reopen the schema editor.")
    if info.contract_schema:
        raise HTTPException(409, "The event catalog manages this schema.")
    if info.type not in {"NONE", "STRING"}:
        raise HTTPException(409, "Pulsar manages the schema for this topic.")
    return info


@router.post("/schema/draft")
async def draft_schema(
    path: WritableTopic, pulsar: PulsarClient, db: DbSession, data: SchemaDraftRequest
) -> dict[str, str]:
    info = await editable_schema(path, pulsar, db, data.revision)
    return {"definition": await generate_schema(info, data)}


@router.put("/schema")
async def save_schema(
    path: WritableTopic,
    pulsar: PulsarClient,
    db: DbSession,
    data: SchemaChange,
    audit: AuditSvc,
    request_info: RequestInfo,
) -> TopicSchema:
    info = await editable_schema(path, pulsar, db, data.revision)
    if data.definition is not None:
        await check_json(None, data.definition)
    schemas = TopicSchemas(db.store, pulsar.environment_id, path)
    await schemas.replace(info.definition if info.console_schema else None, data.definition)
    await audit.log_update(
        resource_type=ResourceType.TOPIC,
        resource_id=f"persistent://{path}",
        details={"console_json_schema": "saved" if data.definition is not None else "removed"},
        **request_info,
    )
    return await read_schema(pulsar, path, db)


@router.get("")
async def composer(path: Topic, pulsar: PulsarClient, db: DbSession) -> TopicSchema:
    return await read_schema(pulsar, path, db)


@router.post("/validate")
async def validate(
    path: Topic, pulsar: PulsarClient, db: DbSession, data: Message
) -> dict[str, int]:
    size = await validate_message(await read_schema(pulsar, path, db), data)
    return {"size": size}


@router.post("/draft")
async def draft(
    path: Topic, pulsar: PulsarClient, db: DbSession, data: DraftRequest
) -> dict[str, str]:
    return {"payload": await generate_draft(await read_schema(pulsar, path, db), data)}


@router.post("/publish")
async def send(
    path: Topic,
    pulsar: PulsarClient,
    db: DbSession,
    data: Message,
    audit: AuditSvc,
    request_info: RequestInfo,
) -> dict[str, str]:
    info = await read_schema(pulsar, path, db)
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
