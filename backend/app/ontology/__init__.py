"""The versioned Console vocabulary and its named graphs."""

from typing import TYPE_CHECKING
from uuid import UUID

from rdflib import Graph, Literal, URIRef

from app.core.indentiadb import IndentiaDB, StoreError, literal
from app.models import Environment, Permission, Role, RolePermission, User, UserRole
from app.ontology.vocabulary import (
    REFERENCE,
    TBOX,
    XSD,
    kind,
    link,
    release,
    resource,
    triples,
    validate_instances,
)

if TYPE_CHECKING:
    from app.core.database import GraphSession, Snapshot

VERSION = "2.2.0"


def access(db: IndentiaDB, snapshot: "Snapshot") -> set[str]:
    """Project grants without credentials, identity claims or session details."""
    result = set()
    for (model, identifier), fields in snapshot.items():
        if model not in (Environment, Role, User, UserRole, Permission, RolePermission):
            continue
        cls = "PermissionDefinition" if model is Permission else model.__name__
        node = resource(db, cls, identifier)
        result.add(kind(node, cls))
        if model in (Role, Environment):
            result.add(link(node, "name", literal(fields["name"])))
        if model is Role:
            result.add(
                link(node, "inEnvironment", resource(db, "Environment", fields["environment_id"]))
            )
        if model is Permission:
            result.add(link(node, "action", literal(fields["action"])))
            result.add(link(node, "resourceLevel", literal(fields["resource_level"])))
        if model is UserRole:
            user = resource(db, "User", fields["user_id"])
            role = resource(db, "Role", fields["role_id"])
            result.update(
                [
                    link(user, "hasRole", role),
                    link(node, "assignedUser", user),
                    link(node, "assignedRole", role),
                ]
            )
        if model is RolePermission:
            permission = snapshot[Permission, UUID(fields["permission_id"])]
            role_fields = snapshot[Role, UUID(fields["role_id"])]
            role = resource(db, "Role", fields["role_id"])
            definition = resource(db, "PermissionDefinition", fields["permission_id"])
            scope = resource(db, "ResourceScope", identifier)
            env = resource(db, "Environment", role_fields["environment_id"])
            result.update(
                [
                    kind(node, "Permission"),
                    link(role, "grantsPermission", node),
                    link(node, "definition", definition),
                    link(node, "appliesTo", scope),
                    link(node, "action", literal(permission["action"])),
                    kind(scope, "ResourceScope"),
                    link(scope, "inEnvironment", env),
                    link(scope, "resourceLevel", literal(permission["resource_level"])),
                ]
            )
            if fields.get("resource_pattern") is not None:
                result.add(link(scope, "pattern", literal(fields["resource_pattern"])))
    return result


async def _shared(db: IndentiaDB, name: str, graph: Graph) -> None:
    # Never clear a shared graph. Only this release's subjects are in scope.
    subjects = " ".join(sorted({s.n3() for s in graph.subjects()}))
    query = f"SELECT ?s ?p ?o WHERE {{ VALUES ?s {{ {subjects} }} GRAPH {name} {{ ?s ?p ?o }} }} ORDER BY ?s ?p ?o"

    async def read():
        result = Graph()
        offset = 0
        while True:
            rows = (await db.request("sparql", f"{query} LIMIT 1000 OFFSET {offset}"))["results"][
                "bindings"
            ]
            for row in rows:
                obj = row["o"]
                value = (
                    URIRef(obj["value"])
                    if obj["type"] == "uri"
                    else Literal(
                        obj["value"],
                        lang=obj.get("xml:lang"),
                        datatype=obj.get("datatype")
                        if obj.get("datatype") != XSD + "string"
                        else None,
                    )
                )
                result.add((URIRef(row["s"]["value"]), URIRef(row["p"]["value"]), value))
            if len(rows) < 1000:
                return result
            offset += len(rows)

    current = await read()
    if current - graph:
        raise StoreError(f"Conflicting ontology in {name}")
    missing = graph - current
    if missing:
        await db.update(
            f"INSERT DATA {{ GRAPH {name} {{ {' '.join(sorted(triples(missing)))} }} }}"
        )
        if graph - await read():
            raise StoreError(f"Unable to verify {name}")


async def install(session: "GraphSession") -> None:
    from app.core.database import REVISION

    await session.flush()
    db = session.store
    _, ontology, reference, _ = release()
    await _shared(db, TBOX, ontology)
    await _shared(db, REFERENCE, reference)
    graph = db.graph("access")
    expected = access(db, session.snapshot())
    query = f"SELECT ?s ?p ?o (isIRI(?o) AS ?ref) WHERE {{ GRAPH {graph} {{ ?s ?p ?o }} }} ORDER BY ?s ?p ?o"

    async def matches():
        actual = set()
        async for row in db.pages(query):
            obj = f"<{row['o']}>" if row["ref"] == "true" else literal(row["o"])
            actual.add(f"<{row['s']}> <{row['p']}> {obj} .")
        return actual == expected

    if not await matches():
        await validate_instances(expected)
        guard = f"GRAPH {session.graph} {{ {session.graph} {REVISION}"
        condition = (
            guard + f' "{session.revision}" }}'
            if session.revision
            else "FILTER NOT EXISTS { " + guard + " ?rev } }"
        )
        # A separate, tenant-owned projection can be rebuilt from the guarded snapshot.
        await db.update(f"""DELETE {{ GRAPH {graph} {{ ?s ?p ?o }} }}
            INSERT {{ GRAPH {graph} {{ {" ".join(sorted(expected))} }} }}
            WHERE {{ {condition} OPTIONAL {{ GRAPH {graph} {{ ?s ?p ?o }} }} }}""")
        if not await matches():
            raise StoreError("Unable to verify projected role graph")
