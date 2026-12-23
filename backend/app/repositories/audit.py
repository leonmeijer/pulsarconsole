"""Append individual audit records, indexed by time, actor, action and target."""

from datetime import UTC, datetime
from typing import Any, Literal
from uuid import UUID

from app.core.database import GraphSession
from app.core.indentiadb import IndentiaDB, literal
from app.models.audit import AuditEvent
from app.repositories.base import BaseRepository


def stamp(value: datetime) -> str:
    return value.astimezone(UTC).isoformat(timespec="microseconds")


def event_triples(store: IndentiaDB, event: AuditEvent) -> str:
    fields = {
        "time": stamp(event.timestamp),
        "action": event.action,
        "resource_type": event.resource_type,
        "resource_id": event.resource_id,
        "user_id": str(event.user_id or (event.request_params or {}).get("user_id", "")),
        "event": event.model_dump_json(),
    }
    return " ".join(
        f"{store.iri(f'AuditEvent:{event.id}')} <urn:pc:{k}> {literal(v)} ."
        for k, v in fields.items()
    )


class AuditRepository(BaseRepository[AuditEvent]):
    def __init__(self, session: GraphSession):
        super().__init__(AuditEvent, session)
        self.store = session.store
        self.graph = self.store.iri("audit")

    async def create_event(
        self,
        action: str,
        resource_type: str,
        resource_id: str,
        status: str,
        request_params: dict[str, Any] | None = None,
        error_message: str | None = None,
    ) -> AuditEvent:
        return await self.create(
            action=action,
            resource_type=resource_type,
            resource_id=resource_id,
            status=status,
            request_params=request_params,
            error_message=error_message,
        )

    def where(
        self,
        start_time: datetime | None = None,
        end_time: datetime | None = None,
        resource_type: str | None = None,
        action: str | None = None,
        resource_id: str | None = None,
        user_id: str | None = None,
    ) -> str:
        patterns = ["?s <urn:pc:time> ?t ."]
        for field, value in (
            ("resource_type", resource_type),
            ("action", action),
            ("resource_id", resource_id),
            ("user_id", user_id),
        ):
            if value is not None:
                patterns.append(
                    f"?s <urn:pc:{field}> {literal(str(getattr(value, 'value', value)))} ."
                )
        for op, boundary in ((">=", start_time), ("<=", end_time)):
            if boundary:
                patterns.append(f"FILTER (?t {op} {literal(stamp(boundary))})")
        return " ".join(patterns)

    async def get_by_id(self, id: UUID) -> AuditEvent | None:
        subject = self.store.iri(f"AuditEvent:{UUID(str(id))}")
        rows = await self.store.select(
            f"SELECT ?event WHERE {{ GRAPH {self.graph} {{ {subject} <urn:pc:event> ?event }} }}"
        )
        return AuditEvent.model_validate_json(rows[0]["event"]) if rows else None

    async def get_events(
        self,
        action: str | None = None,
        resource_type: str | None = None,
        resource_id: str | None = None,
        user_id: str | None = None,
        start_time: datetime | None = None,
        end_time: datetime | None = None,
        limit: int = 100,
        offset: int = 0,
    ) -> list[AuditEvent]:
        conditions = self.where(start_time, end_time, resource_type, action, resource_id, user_id)
        rows = await self.store.select(
            f"SELECT ?event ?t ?s WHERE {{ GRAPH {self.graph} {{ ?s <urn:pc:event> ?event . {conditions} }} }} ORDER BY DESC(?t) ?s LIMIT {int(limit)} OFFSET {int(offset)}"
        )
        return [AuditEvent.model_validate_json(row["event"]) for row in rows]

    async def query_events(
        self,
        start_time: datetime | None = None,
        end_time: datetime | None = None,
        resource_type: str | None = None,
        action: str | None = None,
        resource_id: str | None = None,
        skip: int = 0,
        limit: int = 100,
    ) -> list[AuditEvent]:
        return await self.get_events(
            action, resource_type, resource_id, None, start_time, end_time, limit, skip
        )

    async def count_events(
        self,
        start_time: datetime | None = None,
        end_time: datetime | None = None,
        resource_type: str | None = None,
        action: str | None = None,
    ) -> int:
        conditions = self.where(start_time, end_time, resource_type, action)
        rows = await self.store.select(
            f"SELECT (COUNT(?s) AS ?n) WHERE {{ GRAPH {self.graph} {{ {conditions} }} }}"
        )
        return int(rows[0]["n"]) if rows else 0

    async def get_recent_by_resource(
        self, resource_type: str, resource_id: str, limit: int = 10
    ) -> list[AuditEvent]:
        return await self.get_events(
            resource_type=resource_type, resource_id=resource_id, limit=limit
        )

    async def grouped(
        self,
        field: Literal["action", "resource_type"],
        start_time: datetime | None,
        end_time: datetime | None,
    ) -> dict[str, int]:
        conditions = self.where(start_time, end_time)
        rows = await self.store.select(
            f"SELECT ?key (COUNT(?s) AS ?n) WHERE {{ GRAPH {self.graph} {{ ?s <urn:pc:{field}> ?key . {conditions} }} }} GROUP BY ?key"
        )
        return {r["key"]: int(r["n"]) for r in rows}

    async def count_by_action(
        self, start_time: datetime | None = None, end_time: datetime | None = None
    ) -> dict[str, int]:
        return await self.grouped("action", start_time, end_time)

    async def count_by_resource(
        self, start_time: datetime | None = None, end_time: datetime | None = None
    ) -> dict[str, int]:
        return await self.grouped("resource_type", start_time, end_time)

    async def delete_before(self, cutoff: datetime) -> int:
        removed = await self.store.update(f"""DELETE {{ GRAPH {self.graph} {{ ?s ?p ?o }} }}
        WHERE {{ GRAPH {self.graph} {{ ?s <urn:pc:time> ?t . ?s ?p ?o . FILTER (?t < {literal(stamp(cutoff))}) }} }}""")
        return removed // 6
