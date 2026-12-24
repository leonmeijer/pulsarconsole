"""Private Console JSON Schemas. Read only the requested topic, outside the control snapshot."""

from hashlib import sha256
from uuid import UUID

from app.core.indentiadb import Conflict, IndentiaDB, StoreError, literal


class TopicSchemas:
    def __init__(self, store: IndentiaDB, environment_id: str | None, path: str) -> None:
        self.store = store
        graph = store.iri(f"topic-schemas:{UUID(str(environment_id))}")
        subject = store.iri("topic:" + sha256(path.encode()).hexdigest())
        self.pattern = f"GRAPH {graph} {{ {subject} <urn:pc:jsonSchema> ?definition }}"

    async def get(self) -> str | None:
        rows = await self.store.select(f"SELECT ?definition WHERE {{ {self.pattern} }}")
        if len(rows) > 1:
            raise StoreError("Ambiguous topic schema")
        return rows[0]["definition"] if rows else None

    async def replace(self, previous: str | None, definition: str | None) -> None:
        if previous == definition:
            return
        guard = f"FILTER NOT EXISTS {{ {self.pattern} }}"
        changes = ""
        if previous is not None:
            guard = self.pattern.replace("?definition", literal(previous))
            changes = f"DELETE {{ {guard} }}"
        if definition is not None:
            new = self.pattern.replace("?definition", literal(definition))
            changes += f" INSERT {{ {new} }}"
        if not await self.store.update(f"{changes} WHERE {{ {guard} }}"):
            raise Conflict("The topic schema changed. Reopen it before saving.")

    async def clear(self) -> None:
        await self.store.update(f"DELETE {{ {self.pattern} }} WHERE {{ {self.pattern} }}")
