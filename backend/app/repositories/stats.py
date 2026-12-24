"""Publish an immutable named graph only after the whole batch has passed validation."""

from collections.abc import Sequence
from datetime import UTC, datetime, timedelta
from itertools import batched
from typing import cast
from uuid import UUID, uuid4

from rdflib import RDFS

from app.core.database import GraphSession
from app.core.indentiadb import StoreError, literal
from app.models import Aggregation, BrokerStats, Environment, SubscriptionStats, TopicStats
from app.ontology.observations import (
    ENCODING,
    MODELS,
    ObservationGraph,
    Sample,
    Topology,
    read_samples,
)
from app.ontology.vocabulary import kind, link, resource, term, validate_instances


class Measurements:
    def __init__(self, session: GraphSession, environment_id: UUID | str | None = None) -> None:
        self.session = session
        self.store = session.store
        self.catalog = self.store.graph("measurements")
        self.legacy = self.store.iri("measurements")
        active = session.first(Environment, is_active=True)
        self.environment_id = (
            UUID(str(environment_id)) if environment_id else (active.id if active else None)
        )

    def series[T: Sample](self, model: type[T], env: UUID) -> str:
        return resource(self.store, "Series", f"{model.__name__}-{env}")

    def batch(self, identifier: UUID):
        return resource(self.store, "Batch", identifier), self.store.graph(f"batch/{identifier}")

    async def publish[T: Sample](
        self,
        model: type[T],
        rows: Sequence[T],
        *,
        collected_at: datetime | None = None,
        verify: bool = False,
        topology: Topology | None = None,
    ) -> int:
        timestamp = int((collected_at or datetime.now(UTC)).timestamp() * 1_000_000)
        await self.stage(model, rows, timestamp, verify, topology or Topology())
        self.session.stats_cache.pop(self.series(model, self.environment_id), None)
        return len(rows)

    async def stage[T: Sample](
        self,
        model: type[T],
        rows: Sequence[T],
        timestamp: int,
        verify: bool,
        extra: Topology,
        *,
        replace: str | None = None,
    ) -> None:
        env = self.environment_id
        if not env or not self.session.get(Environment, env):
            raise ValueError("Missing environment")
        if model not in MODELS or any(
            type(r) is not model or r.environment_id != env for r in rows
        ):
            raise ValueError("Mixed measurement collection")
        if len({r.id for r in rows}) != len(rows):
            raise ValueError("Duplicate observation identity")
        series = self.series(model, env)
        batch, graph = self.batch(uuid4())
        observations = ObservationGraph(self.store, env)
        observations.topology(extra)
        for row in rows:
            observations.add(row, extra)
        catalog = {
            kind(series, "Series"),
            kind(batch, "Batch"),
            link(series, "batch", batch),
            link(batch, "at", str(timestamp)),
            link(batch, "count", str(len(rows))),
            link(batch, "encoding", literal(ENCODING)),
            f"{batch} {RDFS.seeAlso.n3()} {graph} .",
        }
        await validate_instances(observations.data | catalog)
        for page in batched(sorted(observations.data), 500):
            affected = await self.store.update(
                f"INSERT DATA {{ GRAPH {graph} {{ {' '.join(page)} }} }}"
            )
            if affected != len(page):
                raise StoreError("Incomplete observation write")
        if verify:
            actual = await read_samples(self.store, graph, model, env, len(rows))
            if {r.id: r for r in actual} != {r.id: r for r in rows}:
                raise StoreError("Measurement verification failed")
        insert = f"GRAPH {self.catalog} {{ {' '.join(sorted(catalog))} }}"
        if replace is None:
            query = f"INSERT DATA {{ {insert} }}"
        else:
            old_series = self.store.iri(f"series:{model.__name__}:{env}")
            old = f"{old_series} <urn:pc:batch> {replace} . {replace} ?p ?o"
            query = f"""DELETE {{ GRAPH {self.legacy} {{ {old} }} GRAPH {replace} {{ ?s ?a ?b }} }}
                INSERT {{ {insert} }} WHERE {{
                    GRAPH {self.legacy} {{ {old} . {replace} <urn:pc:at> {timestamp} .
                      {replace} <urn:pc:count> {len(rows)} }}
                    OPTIONAL {{ GRAPH {replace} {{ ?s ?a ?b }} }}
                }}"""
        if not await self.store.update(query):
            raise StoreError("Catalog update failed")

    async def legacy_rows[T: Sample](self, model: type[T], graph: str, count: int) -> list[T]:
        query = f"SELECT ?s ?data WHERE {{ GRAPH {graph} {{ ?s <urn:pc:sample> ?data }} }} ORDER BY ?s ?data"
        result = [model.model_validate_json(r["data"]) async for r in self.store.pages(query)]
        if len(result) != count or any(r.environment_id != self.environment_id for r in result):
            raise StoreError("Invalid legacy measurement graph")
        return result

    async def published[T: Sample](self, model: type[T]) -> tuple[str, int, int] | None:
        """Resolve only a catalog-published typed snapshot for the selected environment."""
        if not self.environment_id:
            return None
        series = self.series(model, self.environment_id)
        entries = await self.store.select(f"""SELECT ?batch ?time ?n ?encoding ?g WHERE {{ GRAPH {self.catalog} {{
            {series} {term("batch")} ?batch . ?batch {term("at")} ?time . ?batch {term("count")} ?n .
            ?batch {term("encoding")} ?encoding . ?batch {RDFS.seeAlso.n3()} ?g .
        }} }} ORDER BY DESC(?time) LIMIT 1""")
        if not entries:
            return None
        row = entries[0]
        batch, graph = self.batch(UUID(row["batch"].rsplit("/", 1)[1]))
        if row["encoding"] != ENCODING or f"<{row['g']}>" != graph or f"<{row['batch']}>" != batch:
            raise StoreError("Invalid observation catalog")
        return graph, int(row["n"]), int(row["time"])

    async def latest[T: Sample](self, model: type[T]) -> list[T]:
        env = self.environment_id
        if not env:
            return []
        series = self.series(model, env)
        cache = self.session.stats_cache
        if series not in cache:
            samples = []
            if entry := await self.published(model):
                graph, count, _ = entry
                samples = await read_samples(self.store, graph, model, env, count)
            else:
                old = self.store.iri(f"series:{model.__name__}:{env}")
                legacy = await self.store.select(f"""SELECT ?batch ?time ?n WHERE {{ GRAPH {self.legacy} {{
                   {old} <urn:pc:batch> ?batch . ?batch <urn:pc:at> ?time . ?batch <urn:pc:count> ?n .
                }} }} ORDER BY DESC(?time) LIMIT 1""")
                if legacy:
                    graph = self.store.iri("batch:" + str(UUID(legacy[0]["batch"].split(":")[-1])))
                    samples = await self.legacy_rows(model, graph, int(legacy[0]["n"]))
            cache[series] = samples
        return cast("list[T]", cache[series])

    async def cleanup(self, days: int) -> dict[str, int]:
        cutoff = int((datetime.now(UTC) - timedelta(days=days)).timestamp() * 1_000_000)
        result = {"topic_stats": 0, "subscription_stats": 0, "broker_stats": 0, "aggregations": 0}
        names = {cls.__name__: key for cls, key in zip(MODELS, result, strict=True)}
        for legacy in (False, True):
            catalog = self.legacy if legacy else self.catalog
            edge, time, count = [
                f"<urn:pc:{key}>" if legacy else term(key) for key in ("batch", "at", "count")
            ]
            while True:
                rows = await self.store.select(f"""SELECT ?s ?batch ?n WHERE {{ GRAPH {catalog} {{
                    ?s {edge} ?batch . ?batch {time} ?t . ?batch {count} ?n . FILTER (?t < {cutoff})
                }} }} LIMIT 100""")
                if not rows:
                    break
                for row in rows:
                    if legacy:
                        batch = graph = self.store.iri(
                            "batch:" + str(UUID(row["batch"].split(":")[-1]))
                        )
                        name = row["s"].split(":")[-2]
                    else:
                        batch, graph = self.batch(UUID(row["batch"].rsplit("/", 1)[1]))
                        name = row["s"].rsplit("/", 1)[1].split("-", 1)[0]
                    if name not in names or batch != f"<{row['batch']}>":
                        raise StoreError("Invalid batch reference")
                    entry = f"?s {edge} {batch} . {batch} ?p ?o"
                    removed = await self.store.update(f"""DELETE {{ GRAPH {graph} {{ ?a ?b ?c }} GRAPH {catalog} {{ {entry} }} }}
                        WHERE {{ GRAPH {catalog} {{ {entry} }} OPTIONAL {{ GRAPH {graph} {{ ?a ?b ?c }} }} }}""")
                    if not removed:
                        raise StoreError("Unable to retire measurement batch")
                    self.session.stats_cache.clear()
                    result[names[name]] += int(row["n"])
        return result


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
