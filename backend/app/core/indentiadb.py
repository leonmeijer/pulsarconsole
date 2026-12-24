"""Small async client for IndentiaDB Community's SPARQL endpoints."""

import json
import re
from collections.abc import AsyncIterator
from typing import Any

import httpx

from app.config import settings


class Conflict(Exception):
    """The graph changed since it was read, or a uniqueness condition failed."""


class StoreError(Exception):
    """The server could not confirm a read or a write."""


def literal(value: str) -> str:
    return json.dumps(value, ensure_ascii=False)


class IndentiaDB:
    def __init__(self) -> None:
        self.prefix = f"urn:pc:v2:{settings.indentiadb_namespace}:"
        self.tenant = settings.indentia_tenant_slug or settings.indentiadb_namespace
        if not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", self.tenant) or re.fullmatch(
            r"[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}", self.tenant
        ):
            raise StoreError("Set INDENTIA_TENANT_SLUG to the registered installation slug")
        self.base = settings.iri_base
        self.source = f"{self.base}sources/{self.tenant}/pulsar-console/"
        headers = {}
        if settings.indentiadb_token:
            if settings.indentiadb_token.startswith("bws://"):
                raise StoreError("Unresolved IndentiaDB service token")
            headers["Authorization"] = f"Bearer {settings.indentiadb_token}"
        self.client = httpx.AsyncClient(
            base_url=settings.indentiadb_url.rstrip("/") + "/",
            headers=headers,
            timeout=settings.indentiadb_timeout,
            trust_env=False,
        )

    def graph(self, suffix: str) -> str:
        return f"<{self.source}{suffix}>"

    def iri(self, suffix: str) -> str:
        # Only internal identifiers, enum constants and canonical UUIDs go here.
        return f"<{self.prefix}{suffix}>"

    async def request(self, operation: str, query: str) -> dict[str, Any]:
        read = operation == "sparql"
        try:
            response = await self.client.post(
                operation,
                content=query.encode(),
                headers={
                    "Content-Type": "application/sparql-query"
                    if read
                    else "application/sparql-update",
                    "Accept": "application/sparql-results+json" if read else "application/json",
                },
            )
            response.raise_for_status()
            result = response.json()
            if not isinstance(result, dict):
                raise StoreError("Unexpected IndentiaDB response")
            return result
        except (httpx.HTTPError, ValueError) as exc:
            # Never include the request, response body or credentials in API errors.
            raise StoreError(f"IndentiaDB {operation} failed") from exc

    async def select(self, query: str) -> list[dict[str, str]]:
        response = await self.request("sparql", query)
        try:
            return [
                {k: v["value"] for k, v in row.items()} for row in response["results"]["bindings"]
            ]
        except (KeyError, TypeError) as exc:
            raise StoreError("Invalid SELECT response") from exc

    async def pages(self, ordered_query: str, size: int = 1000) -> AsyncIterator[dict[str, str]]:
        offset = 0
        while True:
            rows = await self.select(f"{ordered_query} LIMIT {size} OFFSET {offset}")
            for row in rows:
                yield row
            if len(rows) < size:
                break
            offset += size

    async def update(self, query: str) -> int:
        response = await self.request("update", query)
        count = response.get("affected_triples")
        if response.get("success") is not True or not isinstance(count, int):
            raise StoreError("IndentiaDB did not confirm the update")
        return count
