"""Typed observation values and the topology seen during their collection."""

import math
from dataclasses import dataclass, field
from datetime import datetime
from functools import lru_cache
from typing import Any
from urllib.parse import quote
from uuid import UUID

from app.core.indentiadb import IndentiaDB, StoreError, literal
from app.models import Aggregation, BrokerStats, SubscriptionStats, TopicStats
from app.ontology.vocabulary import TYPE, XSD, kind, link, resource, term

type Sample = TopicStats | BrokerStats | SubscriptionStats | Aggregation
MODELS = (TopicStats, SubscriptionStats, BrokerStats, Aggregation)
ENCODING = "rdf-1"
DATATYPES = {str: "string", int: "integer", float: "double", datetime: "dateTime"}


@lru_cache
def columns(model):
    fields = {}
    for name, spec in model.model_fields.items():
        if name in {"id", "environment_id"}:
            continue
        first, *tail = name.split("_")
        predicate = term(first + "".join(x.title() for x in tail))
        fields[predicate[1:-1]] = (name, XSD + DATATYPES[spec.annotation])
    return fields


def typed(value, datatype):
    if isinstance(value, datetime):
        value = value.isoformat()
    if isinstance(value, float) and not math.isfinite(value):
        raise ValueError("Non-finite measurement")
    return f"{literal(str(value))}^^<{datatype}>"


@dataclass
class Topology:
    """Optional data observed via authenticated Pulsar calls in this poll only."""

    clusters: dict[str, list[str]] = field(default_factory=dict)
    brokers: dict[str, list[str]] = field(default_factory=dict)
    namespaces: set[tuple[str, str]] = field(default_factory=set)
    topics: dict[UUID, dict[str, Any]] = field(default_factory=dict)


class ObservationGraph:
    def __init__(self, db: IndentiaDB, environment_id: UUID):
        self.db = db
        self.env = environment_id
        self.environment = resource(db, "Environment", environment_id)
        self.data: set[str] = set()

    def node(self, cls, *path):
        key = ":".join([str(self.env), *(quote(str(x), safe="") for x in path)])
        subject = resource(self.db, cls, key)
        self.data.update(
            (
                kind(subject, cls),
                link(subject, "name", literal(path[-1])),
                link(subject, "inEnvironment", self.environment),
            )
        )
        return subject

    def namespace(self, tenant, namespace):
        parent = self.node("Tenant", tenant)
        node = self.node("Namespace", tenant, namespace)
        self.data.add(link(parent, "hasNamespace", node))
        return node

    def topology(self, extra: Topology):
        for tenant, clusters in extra.clusters.items():
            node = self.node("Tenant", tenant)
            for cluster in clusters:
                root = self.node("Cluster", cluster)
                self.data.update(
                    (link(self.environment, "hasCluster", root), link(root, "hasTenant", node))
                )
        for cluster, brokers in extra.brokers.items():
            root = self.node("Cluster", cluster)
            self.data.add(link(self.environment, "hasCluster", root))
            for broker in brokers:
                self.data.add(link(root, "hasBroker", self.node("Broker", broker)))
        for tenant, ns in extra.namespaces:
            self.namespace(tenant, ns)

    def clients(self, topic, path, metadata):
        for name in metadata.get("producers", []):
            self.data.add(link(topic, "hasProducer", self.node("Producer", *path, name)))
        for sub, consumers in metadata.get("subscriptions", {}).items():
            node = self.node("Subscription", *path, sub)
            self.data.add(link(topic, "hasSubscription", node))
            for name in consumers:
                self.data.add(link(node, "hasConsumer", self.node("Consumer", *path, sub, name)))
        if broker := metadata.get("broker"):
            self.data.add(link(self.node("Broker", broker), "hostsTopic", topic))
        if schema := metadata.get("schema"):
            fmt, version = schema
            node = self.node("Schema", *path, version or "", fmt)
            self.data.update(
                (link(topic, "hasSchema", node), link(node, "schemaType", literal(fmt)))
            )
            if version is not None:
                self.data.add(link(node, "schemaVersion", literal(version)))

    def add(self, row: Sample, extra: Topology):
        cls = type(row)
        sample = resource(self.db, cls.__name__, row.id)
        self.data.update(
            (
                kind(sample, cls.__name__),
                kind(sample, "Observation"),
                link(sample, "inEnvironment", self.environment),
            )
        )
        for pred, (name, datatype) in columns(cls).items():
            self.data.add(f"{sample} <{pred}> {typed(getattr(row, name), datatype)} .")
        if isinstance(row, Aggregation):
            root = self.node("AggregateTarget", row.aggregation_type, row.aggregation_key)
            tenant, _, ns = row.aggregation_key.partition("/")
            if row.aggregation_type == "tenant":
                self.data.add(link(sample, "forResource", self.node("Tenant", tenant)))
            elif row.aggregation_type == "namespace" and ns:
                self.data.add(link(sample, "forResource", self.namespace(tenant, ns)))
        elif isinstance(row, BrokerStats):
            root = self.node("Broker", row.broker_url)
        else:
            path = (row.tenant, row.namespace, row.topic)
            ns = self.namespace(row.tenant, row.namespace)
            topic = self.node("Topic", *path)
            self.data.add(link(ns, "hasTopic", topic))
            if isinstance(row, SubscriptionStats):
                root = self.node("Subscription", *path, row.subscription)
                self.data.add(link(topic, "hasSubscription", root))
            else:
                root = topic
                self.clients(topic, path, extra.topics.get(row.id, {}))
        self.data.add(link(root, "hasSample", sample))


async def read_samples[T: Sample](
    db: IndentiaDB, graph: str, model: type[T], env: UUID, count: int
) -> list[T]:
    # Preserve the datatype and term kind from SPARQL JSON, including across page boundaries.
    fields = columns(model)
    query = f"""SELECT ?s ?p ?o WHERE {{ GRAPH {graph} {{
        ?s {TYPE} {term(model.__name__)} . ?s ?p ?o
    }} }} ORDER BY ?s ?p ?o"""
    records = {}
    offset = 0
    while True:
        response = await db.request("sparql", f"{query} LIMIT 1000 OFFSET {offset}")
        bindings = response["results"]["bindings"]
        for binding in bindings:
            subject, pred, obj = binding["s"]["value"], binding["p"]["value"], binding["o"]
            if pred not in fields and pred != term("inEnvironment")[1:-1]:
                continue
            if subject not in records:
                identifier = UUID(subject.rsplit("/", 1)[1])
                if resource(db, model.__name__, identifier) != f"<{subject}>":
                    raise StoreError("Unexpected observation identity")
                records[subject] = {"id": identifier}
            record = records[subject]
            if pred in fields:
                name, datatype = fields[pred]
                if (
                    obj["type"] != "literal"
                    or obj.get("datatype", XSD + "string") != datatype
                    or "xml:lang" in obj
                ):
                    raise StoreError("Unexpected observation datatype")
                value = obj["value"]
            else:
                if obj["type"] != "uri" or resource(db, "Environment", env) != f"<{obj['value']}>":
                    raise StoreError("Unexpected measurement environment")
                name, value = "environment_id", env
            if name in record:
                raise StoreError("Duplicate observation value")
            record[name] = value
        if len(bindings) < 1000:
            break
        offset += len(bindings)
    if len(records) != count or any(
        set(row) != set(model.model_fields) for row in records.values()
    ):
        raise StoreError("Incomplete measurement graph")
    return [model.model_validate(row) for row in records.values()]
