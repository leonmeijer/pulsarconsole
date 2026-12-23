"""Immutable measurement graphs. Publish a catalog entry only after all pages exist."""

from collections.abc import Sequence
from datetime import UTC, datetime, timedelta
from typing import cast
from urllib.parse import quote
from uuid import UUID, uuid4

from app.core.database import GraphSession
from app.core.indentiadb import StoreError, literal
from app.models import Aggregation, BrokerStats, Environment, SubscriptionStats, TopicStats

type Sample = TopicStats | BrokerStats | SubscriptionStats | Aggregation


class Measurements:
    def __init__(self, session: GraphSession, environment_id: UUID | str | None = None) -> None:
        self.session = session
        self.store = session.store
        self.catalog = self.store.iri("measurements")
        active = session.first(Environment, is_active=True)
        self.environment_id = (
            UUID(str(environment_id)) if environment_id else (active.id if active else None)
        )

    def series[T: Sample](self, model: type[T], env: UUID) -> str:
        return self.store.iri(f"series:{model.__name__}:{env}")

    def edges(self, row: Sample) -> list[str]:
        """Stable IRIs let SPARQL join subscriptions and topics across successive samples."""
        root = f"Environment:{row.environment_id}"
        links = []
        if isinstance(row, Aggregation):
            parts = [("aggregation", row.aggregation_type + "/" + row.aggregation_key)]
        elif isinstance(row, BrokerStats):
            parts = [("broker", row.broker_url)]
        else:
            parts = [("tenant", row.tenant), ("namespace", row.namespace), ("topic", row.topic)]
            if isinstance(row, SubscriptionStats):
                parts.append(("subscription", row.subscription))
        for kind, name in parts:
            child = f"{root}:{kind}:{quote(name, safe='')}"
            links.append(f"{self.store.iri(root)} <urn:pc:{kind}> {self.store.iri(child)} .")
            root = child
        links.append(f"{self.store.iri(root)} <urn:pc:sample> {literal(row.model_dump_json())} .")
        return links

    async def publish[T: Sample](
        self,
        model: type[T],
        rows: Sequence[T],
        *,
        collected_at: datetime | None = None,
        verify: bool = False,
    ) -> int:
        if not self.environment_id or not self.session.get(Environment, self.environment_id):
            raise ValueError("Missing environment")
        if any(type(r) is not model or r.environment_id != self.environment_id for r in rows):
            raise ValueError("Mixed measurement collection")
        series = self.series(model, self.environment_id)
        graph = self.store.iri("batch:" + str(uuid4()))
        timestamp = int((collected_at or datetime.now(UTC)).timestamp() * 1_000_000)
        for start in range(0, len(rows), 150):
            triples = {t for row in rows[start : start + 150] for t in self.edges(row)}
            await self.store.update(f"INSERT DATA {{ GRAPH {graph} {{ {' '.join(triples)} }} }}")
        if verify:
            query = f"SELECT ?s ?data WHERE {{ GRAPH {graph} {{ ?s <urn:pc:sample> ?data }} }} ORDER BY ?s ?data"
            actual = {r["data"] async for r in self.store.pages(query)}
            if actual != {row.model_dump_json() for row in rows}:
                raise StoreError("Measurement verification failed")
        await self.store.update(f"""INSERT DATA {{ GRAPH {self.catalog} {{
            {series} <urn:pc:batch> {graph} .
            {graph} <urn:pc:at> {timestamp} .
            {graph} <urn:pc:count> {len(rows)} .
        }} }}""")
        self.session.stats_cache.pop(series, None)
        return len(rows)

    async def latest[T: Sample](self, model: type[T]) -> list[T]:
        if not self.environment_id:
            return []
        series = self.series(model, self.environment_id)
        cache = self.session.stats_cache
        if series not in cache:
            rows = await self.store.select(f"""SELECT ?batch ?time ?n WHERE {{ GRAPH {self.catalog} {{
                {series} <urn:pc:batch> ?batch . ?batch <urn:pc:at> ?time . ?batch <urn:pc:count> ?n .
            }} }} ORDER BY DESC(?time) LIMIT 1""")
            samples: list[T] = []
            if rows:
                batch = self.store.iri("batch:" + str(UUID(rows[0]["batch"].split(":")[-1])))
                query = f"SELECT ?s ?data WHERE {{ GRAPH {batch} {{ ?s <urn:pc:sample> ?data }} }} ORDER BY ?s ?data"
                async for r in self.store.pages(query):
                    item = model.model_validate_json(r["data"])
                    if item.environment_id != self.environment_id:
                        raise StoreError("Unexpected measurement environment")
                    samples.append(cast("T", item))
                if len(samples) != int(rows[0]["n"]):
                    raise StoreError("Incomplete measurement graph")
            cache[series] = samples
        return cast("list[T]", cache[series])

    async def cleanup(self, days: int) -> dict[str, int]:
        cutoff = int((datetime.now(UTC) - timedelta(days=days)).timestamp() * 1_000_000)
        result = {"topic_stats": 0, "subscription_stats": 0, "broker_stats": 0, "aggregations": 0}
        names = {
            cls.__name__: key
            for cls, key in zip(
                (TopicStats, SubscriptionStats, BrokerStats, Aggregation), result, strict=True
            )
        }
        while True:
            rows = await self.store.select(f"""SELECT ?s ?batch ?n WHERE {{ GRAPH {self.catalog} {{
                ?s <urn:pc:batch> ?batch . ?batch <urn:pc:at> ?t . ?batch <urn:pc:count> ?n .
                FILTER (?t < {cutoff})
            }} }} LIMIT 100""")
            if not rows:
                return result
            for row in rows:
                batch = self.store.iri("batch:" + str(UUID(row["batch"].split(":")[-1])))
                removed = await self.store.update(f"""DELETE {{ GRAPH {batch} {{ ?a ?b ?c }} GRAPH {self.catalog} {{ ?s <urn:pc:batch> {batch} . {batch} ?p ?o }} }}
                    WHERE {{ GRAPH {self.catalog} {{ ?s <urn:pc:batch> {batch} . {batch} ?p ?o }} OPTIONAL {{ GRAPH {batch} {{ ?a ?b ?c }} }} }}""")
                if not removed:
                    raise StoreError("Unable to retire measurement batch")
                self.session.stats_cache.pop(f"<{row['s']}>", None)
                result[names[row["s"].split(":")[-2]]] += int(row["n"])


class TopicStatsRepository(Measurements):
    async def get_latest_by_topic(
        self, tenant: str, namespace: str, topic: str
    ) -> TopicStats | None:
        return next(
            (
                r
                for r in await self.latest(TopicStats)
                if (r.tenant, r.namespace, r.topic) == (tenant, namespace, topic)
            ),
            None,
        )

    async def get_latest_by_namespace(self, tenant: str, namespace: str) -> list[TopicStats]:
        return [
            r
            for r in await self.latest(TopicStats)
            if (r.tenant, r.namespace) == (tenant, namespace)
        ]


class SubscriptionStatsRepository(Measurements):
    async def get_latest_by_topic(
        self, tenant: str, namespace: str, topic: str
    ) -> list[SubscriptionStats]:
        return [
            r
            for r in await self.latest(SubscriptionStats)
            if (r.tenant, r.namespace, r.topic) == (tenant, namespace, topic)
        ]


class BrokerStatsRepository(Measurements):
    async def get_latest_all(self) -> list[BrokerStats]:
        return await self.latest(BrokerStats)

    async def get_latest_by_broker(self, broker_url: str) -> BrokerStats | None:
        return next((r for r in await self.latest(BrokerStats) if r.broker_url == broker_url), None)


class AggregationRepository(Measurements):
    async def get_by_tenant(self, tenant: str) -> Aggregation | None:
        return next((r for r in await self.get_all_tenants() if r.aggregation_key == tenant), None)

    async def get_by_namespace(self, tenant: str, namespace: str) -> Aggregation | None:
        key = f"{tenant}/{namespace}"
        return next(
            (
                r
                for r in await self.latest(Aggregation)
                if r.aggregation_type == "namespace" and r.aggregation_key == key
            ),
            None,
        )

    async def get_all_tenants(self) -> list[Aggregation]:
        return sorted(
            [r for r in await self.latest(Aggregation) if r.aggregation_type == "tenant"],
            key=lambda r: r.aggregation_key,
        )
