"""A request-scoped unit of work over native RDF resources.

The small configuration/identity graph is read consistently and committed by a
single conditional SPARQL update. Measurements and audit never enter that read.
"""

import json
from collections.abc import AsyncGenerator, Sequence
from datetime import UTC, datetime
from typing import Any, Self, TypeVar, cast
from uuid import UUID, uuid4

from app.config import settings
from app.core.indentiadb import Conflict, IndentiaDB, StoreError, literal
from app.models import (
    ApiToken,
    AuditEvent,
    BaseModel,
    Environment,
    Notification,
    NotificationChannel,
    NotificationDelivery,
    OIDCProvider,
    Permission,
    Role,
    RolePermission,
    Session,
    User,
    UserRole,
)
from app.models.okd_environment import OKDEnvironment
from app.worker.queue import Job

T = TypeVar("T", bound=BaseModel)
type Snapshot = dict[tuple[type[BaseModel], UUID], dict[str, Any]]
CONTROL: tuple[type[BaseModel], ...] = (
    Environment,
    OKDEnvironment,
    User,
    Role,
    Permission,
    RolePermission,
    UserRole,
    Session,
    ApiToken,
    OIDCProvider,
    Notification,
    NotificationChannel,
    NotificationDelivery,
)
KINDS = {model.__name__: model for model in CONTROL}
REFERENCES: dict[str, type[BaseModel]] = {
    "user_id": User,
    "assigned_by": User,
    "created_by_id": User,
    "environment_id": Environment,
    "role_id": Role,
    "permission_id": Permission,
    "notification_id": Notification,
    "channel_id": NotificationChannel,
}
UNIQUE: dict[type[BaseModel], list[tuple[str, ...]]] = {
    Environment: [("name",)],
    OKDEnvironment: [("name",)],
    User: [("email",), ("issuer", "subject")],
    Role: [("environment_id", "name")],
    Permission: [("action", "resource_level")],
    RolePermission: [("role_id", "permission_id", "resource_pattern")],
    UserRole: [("role_id", "user_id")],
    Session: [("access_token_hash",)],
    ApiToken: [("token_hash",)],
    OIDCProvider: [("environment_id",)],
    NotificationChannel: [("name",)],
    NotificationDelivery: [("notification_id", "channel_id")],
}
REVISION = "<urn:pc:revision>"
FIELD = "urn:pc:field:"


class GraphSession:
    def __init__(self) -> None:
        self.store = IndentiaDB()
        self.graph = self.store.iri("control")
        self.records: dict[type[BaseModel], dict[UUID, BaseModel]] = {
            model: {} for model in CONTROL
        }
        self.audit: list[AuditEvent] = []
        self.original: Snapshot = {}
        self.revision: str | None = None
        self.stats_cache: dict[str, Sequence[BaseModel]] = {}

    async def __aenter__(self) -> Self:
        try:
            marker = self.store.iri("import")
            if settings.indentiadb_import_id:
                imported = await self.store.select(
                    f"""SELECT ?id WHERE {{ GRAPH {marker} {{
                        {marker} <urn:pc:status> "verified" ;
                            <urn:pc:importSource> <{self.store.source}> ;
                            <urn:pc:importId> ?id
                    }} }}"""
                )
                if imported != [{"id": settings.indentiadb_import_id}]:
                    raise StoreError("Verified import does not match the selected release")
            else:
                status = await self.store.select(
                    f"SELECT ?state WHERE {{ GRAPH {marker} {{ {marker} <urn:pc:status> ?state }} }}"
                )
                if status and status != [{"state": "verified"}]:
                    raise StoreError("Offline import has not been verified")
            await self.load()
        except BaseException:
            await self.close()
            raise
        return self

    async def __aexit__(self, *args: object) -> None:
        await self.close()

    async def close(self) -> None:
        await self.store.client.aclose()

    async def current_revision(self) -> str | None:
        rows = await self.store.select(
            f"SELECT ?r WHERE {{ GRAPH {self.graph} {{ {self.graph} {REVISION} ?r }} }}"
        )
        if len(rows) > 1:
            raise StoreError("Ambiguous control graph revision")
        return str(UUID(rows[0]["r"])) if rows else None

    async def load(self) -> None:
        for _ in range(3):
            revision = await self.current_revision()
            values: Snapshot = {}
            query = (
                f"SELECT ?s ?p ?o WHERE {{ GRAPH {self.graph} {{ ?s ?p ?o }} }} ORDER BY ?s ?p ?o"
            )
            async for row in self.store.pages(query):
                if row["p"] == REVISION[1:-1]:
                    continue
                kind, raw_id = row["s"].removeprefix(self.store.prefix).split(":")
                key = (KINDS[kind], UUID(raw_id))
                field = row["p"].removeprefix(FIELD)
                obj = row["o"]
                fields = values.setdefault(key, {})
                if field in fields:
                    raise StoreError("Duplicate property in control graph")
                if field in REFERENCES:
                    target = self.store.prefix + REFERENCES[field].__name__ + ":"
                    fields[field] = UUID(obj.removeprefix(target))
                else:
                    fields[field] = json.loads(obj)
            if revision == await self.current_revision():
                break
        else:
            raise Conflict("Configuration changed while reading")
        if revision is None and values:
            raise StoreError("Control graph has no revision")
        self.records = {model: {} for model in CONTROL}
        for (model, identifier), fields in values.items():
            self.add(model(id=identifier, **fields))
        self.revision = revision
        self.original = self.snapshot()
        self.audit.clear()
        self.stats_cache.clear()

    def all(self, model: type[T]) -> list[T]:
        return cast("list[T]", list(self.records[model].values()))

    def find(self, model: type[T], **fields: object) -> list[T]:
        return [r for r in self.all(model) if all(getattr(r, k) == v for k, v in fields.items())]

    def first(self, model: type[T], **fields: object) -> T | None:
        return next(iter(self.find(model, **fields)), None)

    def get(self, model: type[T], identifier: UUID) -> T | None:
        return cast("T | None", self.records[model].get(UUID(str(identifier))))

    def add(self, row: BaseModel) -> None:
        if isinstance(row, AuditEvent):
            self.audit.append(row)
            return
        records = self.records[type(row)]
        if row.id in records:
            raise Conflict("Duplicate resource ID")
        records[row.id] = row

    async def delete(self, row: BaseModel) -> None:
        self.records[type(row)].pop(row.id, None)
        for field, target in REFERENCES.items():
            if type(row) is not target:
                continue
            for model in CONTROL:
                if field not in model.model_fields:
                    continue
                for child in self.find(model, **{field: row.id}):
                    if field in ("assigned_by", "created_by_id"):
                        setattr(child, field, None)
                    else:
                        await self.delete(child)

    async def remove(self, rows: Sequence[BaseModel]) -> int:
        for row in rows:
            await self.delete(row)
        return len(rows)

    async def flush(self) -> None:
        """Check constraints in memory before submitting the atomic graph delta."""
        if len(self.find(Environment, is_active=True)) > 1:
            raise Conflict("Multiple active environments")
        for model, records in self.records.items():
            for fields in UNIQUE.get(model, ()):
                keys = {tuple(getattr(row, f) for f in fields) for row in records.values()}
                if len(keys) != len(records):
                    raise Conflict(f"Duplicate {model.__name__}")
            for field in model.model_fields.keys() & REFERENCES.keys():
                for row in records.values():
                    value = getattr(row, field)
                    if value is not None and value not in self.records[REFERENCES[field]]:
                        raise Conflict(f"Missing reference {model.__name__}.{field}")

    def snapshot(self) -> Snapshot:
        return {
            (model, row.id): {
                field: value
                for field, value in row.model_dump(mode="json", exclude={"id"}).items()
                if value is not None or model.model_fields[field].default is not None
            }
            for model in CONTROL
            for row in self.all(model)
        }

    def triples(self, snapshot: Snapshot) -> set[str]:
        result = set()
        for (model, identifier), fields in snapshot.items():
            subject = self.store.iri(f"{model.__name__}:{identifier}")
            for field, value in fields.items():
                if field in REFERENCES:
                    obj = self.store.iri(f"{REFERENCES[field].__name__}:{UUID(value)}")
                else:
                    obj = literal(
                        json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
                    )
                result.add(f"{subject} <{FIELD}{field}> {obj} .")
        return result

    async def commit(self) -> None:
        state = self.snapshot()
        if state == self.original and not self.audit:
            return
        await self.flush()
        for key, fields in state.items():
            if key in self.original and fields != self.original[key]:
                self.records[key[0]][key[1]].updated_at = datetime.now(UTC)
        state = self.snapshot()
        before, after = self.triples(self.original), self.triples(state)
        delete, insert, where = "", "", ""
        new_revision = self.revision
        if before != after:
            new_revision = str(uuid4())
            guard = f"{self.graph} {REVISION}"
            if self.revision:
                old = f'{guard} "{self.revision}" .'
                where = f"GRAPH {self.graph} {{ {old} }}"
                delete = f"GRAPH {self.graph} {{ {old} {' '.join(before - after)} }}"
            else:
                where = f"FILTER NOT EXISTS {{ GRAPH {self.graph} {{ {guard} ?rev }} }}"
            insert = (
                f'GRAPH {self.graph} {{ {guard} "{new_revision}" . {" ".join(after - before)} }}'
            )
            from app.ontology import access
            from app.ontology.vocabulary import validate_instances

            old_access = access(self.store, self.original)
            new_access = access(self.store, state)
            if old_access != new_access:
                await validate_instances(new_access)
            public_graph = self.store.graph("access")
            if old_access - new_access:
                delete += f" GRAPH {public_graph} {{ {' '.join(sorted(old_access - new_access))} }}"
            if new_access - old_access:
                insert += f" GRAPH {public_graph} {{ {' '.join(sorted(new_access - old_access))} }}"
        # Queue and model mutations share one conditional SPARQL write.
        # Jobs live outside the graph read on every request.
        pending = [
            Job.delivery(row.id).triple(self.store)
            for row in self.find(NotificationDelivery, status="pending")
            if (NotificationDelivery, row.id) not in self.original
        ]
        if pending:
            insert += f" GRAPH {self.store.iri('jobs')} {{ {' '.join(pending)} }}"
        if self.audit:
            from app.repositories.audit import event_triples

            events = " ".join(event_triples(self.store, e) for e in self.audit)
            insert += f" GRAPH {self.store.iri('audit')} {{ {events} }}"
        if before == after:
            query = f"INSERT DATA {{ {insert} }}"
        else:
            query = f"DELETE {{ {delete} }} INSERT {{ {insert} }} WHERE {{ {where} }}"
        if not await self.store.update(query):
            raise Conflict("Configuration changed. Reload and retry.")
        self.revision = new_revision
        self.original = state
        self.audit.clear()

    async def rollback(self) -> None:
        await self.load()


async_session_factory = GraphSession
worker_session_factory = GraphSession


async def init_db() -> None:
    async with GraphSession() as session:
        await session.flush()


async def get_db() -> AsyncGenerator[GraphSession, None]:
    async with GraphSession() as session:
        yield session
        await session.commit()
