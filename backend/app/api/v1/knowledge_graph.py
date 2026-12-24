"""Read-only workspace view of the current environment's published knowledge graph."""

from collections import defaultdict
from datetime import UTC, datetime
from typing import Literal

from fastapi import APIRouter, HTTPException, Response
from pydantic import BaseModel

from app.api.deps import CurrentApprovedUser, DbSession
from app.models import BrokerStats, Environment, SubscriptionStats, TopicStats
from app.ontology.vocabulary import TYPE, release, resource
from app.repositories.stats import Measurements

router = APIRouter(prefix="/knowledge-graph", tags=["Knowledge graph"])


class Node(BaseModel):
    id: str
    kind: str
    name: str
    properties: dict[str, str]


class Edge(BaseModel):
    source: str
    predicate: str
    target: str


class Snapshot(BaseModel):
    environment: str | None
    sampled_at: datetime | None
    nodes: list[Node]
    edges: list[Edge]
    truncated: bool = False


TOPOLOGY = {
    "Cluster",
    "Broker",
    "Tenant",
    "Namespace",
    "Topic",
    "Subscription",
    "Producer",
    "Consumer",
    "Schema",
}
ACCESS = {"User", "Role", "Permission", "ResourceScope"}
LINKS = {
    "hasTenant",
    "hasNamespace",
    "hasBroker",
    "hasTopic",
    "hostsTopic",
    "hasProducer",
    "hasSubscription",
    "hasConsumer",
    "hasSchema",
    "hasRole",
    "grantsPermission",
    "appliesTo",
}
FIELDS = {
    "name",
    "schemaType",
    "schemaVersion",
    "action",
    "resourceLevel",
    "pattern",
    "collectedAt",
    "msgRateIn",
    "msgRateOut",
    "msgThroughputIn",
    "msgThroughputOut",
    "storageSize",
    "backlogSize",
    "msgBacklog",
    "consumerCount",
    "cpuUsage",
    "memoryUsage",
    "directMemoryUsage",
    "tenant",
    "namespace",
    "topic",
    "subscription",
}
MAX_TRIPLES = 50000


@router.get("")
async def knowledge_graph(
    user: CurrentApprovedUser,
    db: DbSession,
    response: Response,
    view: Literal["topology", "access"] = "topology",
) -> Snapshot:
    # Each snapshot spans every Pulsar tenant, just like /brokers/overview.
    if not user.is_global_admin:
        raise HTTPException(403, "Global administrator access required")
    response.headers["Cache-Control"] = "private, no-store"
    env = db.first(Environment, is_active=True)
    if not env:
        return Snapshot(environment=None, sampled_at=None, nodes=[], edges=[])
    store = db.store
    env_id = resource(store, "Environment", env.id)[1:-1]
    samples = Measurements(db, env.id)
    graphs = []
    observed = None
    if view == "access":
        graphs.append(store.graph("access"))
    else:
        for cls in (TopicStats, BrokerStats, SubscriptionStats):
            entry = await samples.published(cls)
            if entry:
                graphs.append(entry[0])
                if cls is TopicStats:
                    observed = datetime.fromtimestamp(entry[2] / 1_000_000, UTC)
    terms = {iri: key for key, iri in release()[0].items()}
    kinds = {}
    properties = defaultdict(dict)
    links = set()
    observations = {}
    scoped = set()
    read = 0
    truncated = False
    for graph in graphs:
        query = f"SELECT ?s ?p ?o WHERE {{ GRAPH {graph} {{ ?s ?p ?o }} }} ORDER BY ?s ?p ?o"
        async for row in store.pages(query):
            read += 1
            if read > MAX_TRIPLES:
                truncated = True
                break
            subject, predicate, obj = row["s"], row["p"], row["o"]
            key = terms.get(predicate)
            if predicate == TYPE[1:-1] and terms.get(obj) in (
                ACCESS if view == "access" else TOPOLOGY
            ):
                kinds[subject] = terms[obj]
            elif key == "inEnvironment" and obj == env_id:
                scoped.add(subject)
            elif key in FIELDS:
                properties[subject][key] = obj
            elif key in LINKS:
                links.add((subject, key, obj))
            elif key == "hasSample":
                observations[subject] = obj
        if truncated:
            break

    visible = set(kinds) & scoped
    if view == "access":
        # A user can have roles in several environments. Only follow this environment's grants.
        roles = {s for s in visible if kinds[s] == "Role"}
        grants = {
            o
            for s, p, o in links
            if s in roles and p == "grantsPermission" and kinds.get(o) == "Permission"
        }
        visible = (
            roles
            | grants
            | {s for s, p, o in links if p == "hasRole" and o in roles and kinds.get(s) == "User"}
        )
        visible.update(
            o
            for s, p, o in links
            if s in grants and p == "appliesTo" and o in scoped and kinds.get(o) == "ResourceScope"
        )
    for subject, predicate, target in links:
        if predicate == "appliesTo" and subject in visible and target in visible:
            properties[subject]["resourceLevel"] = properties[target].get("resourceLevel", "")
    nodes = []
    for subject in sorted(visible):
        props = properties[subject].copy()
        if (sample := observations.get(subject)) in scoped:
            props.update(properties[sample])
        kind = kinds[subject]
        label = (
            props.pop("name", None)
            or props.get("action")
            or props.get("pattern")
            or props.get("resourceLevel")
            or f"{kind} {subject.rsplit('/', 1)[-1][:8]}"
        )
        if kind == "Permission" and props.get("resourceLevel"):
            label = f"{label} · {props['resourceLevel']}"
        nodes.append(Node(id=subject, kind=kind, name=label, properties=props))
    return Snapshot(
        environment=env.name,
        sampled_at=observed,
        nodes=nodes,
        truncated=truncated,
        edges=[
            Edge(source=s, predicate=p, target=o)
            for s, p, o in sorted(links)
            if s in visible and o in visible
        ],
    )
