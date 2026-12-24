"""CE storage contracts for the Pulsar vocabulary."""

from app.models import Environment
from app.ontology import install
from app.ontology.vocabulary import TBOX


async def test_install(db_session):
    db = db_session
    await install(db)
    db.add(Environment(name="local", admin_url="http://pulsar"))
    await db.commit()
    await install(db)
    graph = TBOX
    assert await db.store.select(f"""SELECT ?version WHERE {{ GRAPH {graph} {{
        <https://id.indentia.ai/ontology/module/_/apache-pulsar> <http://www.w3.org/2002/07/owl#versionInfo> ?version
    }} }}""") == [{"version": "1.0.0"}]


async def test_migrate(db_session):
    from uuid import uuid4

    import pytest

    from app.core.indentiadb import StoreError, literal
    from app.models import TopicStats
    from app.ontology.migrate import convert
    from app.repositories.stats import Measurements

    db = db_session
    env = Environment(name="local", admin_url="http://pulsar")
    db.add(env)
    await db.commit()
    repo = Measurements(db, env.id)
    old = db.store.iri("batch:" + str(uuid4()))
    series = db.store.iri(f"series:TopicStats:{env.id}")
    row = TopicStats(
        environment_id=env.id,
        tenant="a",
        namespace="b",
        topic='sp ace/"€',
        msg_rate_in=2.75,
        storage_size=1844674407370955,
    )
    await db.store.update(f"""INSERT DATA {{ GRAPH {repo.legacy} {{
        {series} <urn:pc:batch> {old} . {old} <urn:pc:at> 12 . {old} <urn:pc:count> 1 .
    }} }}""")
    with pytest.raises(StoreError, match="Invalid legacy"):
        await convert(db)
    await db.store.update(f"""INSERT DATA {{ GRAPH {old} {{
       {series} <urn:pc:sample> {literal(row.model_dump_json())} .
    }} }}""")
    assert await repo.latest(TopicStats) == [row]
    assert await convert(db) == 1
    assert await convert(db) == 0
    assert await repo.latest(TopicStats) == [row]
    assert not await db.store.select(f"SELECT ?s WHERE {{ GRAPH {old} {{ ?s ?p ?o }} }}")


async def test_role_projection_recovery_and_revocation(db_session):
    from app.models import Permission, Role, RolePermission, User, UserRole
    from app.ontology.vocabulary import resource, term

    db = db_session
    env = Environment(name='local "dev"', admin_url="http://pulsar")
    user = User(email="hidden@example.org", issuer="example", subject="hidden-claim")
    role = Role(environment_id=env.id, name="operator")
    permission = Permission(action="read", resource_level="topic")
    assignment = UserRole(user_id=user.id, role_id=role.id)
    grant = RolePermission(
        role_id=role.id, permission_id=permission.id, resource_pattern="public/*"
    )
    for item in (env, user, role, permission, assignment, grant):
        db.add(item)
    await db.commit()
    graph = db.store.graph("access")
    principal = resource(db.store, "User", user.id)
    query = f"""SELECT ?pattern ?action WHERE {{ GRAPH {graph} {{
        {principal} {term("hasRole")} ?role .
        ?role {term("grantsPermission")} ?permission .
        ?permission {term("action")} ?action . ?permission {term("appliesTo")} ?scope .
        ?scope {term("pattern")} ?pattern .
    }} }}"""
    expected = [{"pattern": "public/*", "action": "read"}]
    assert await db.store.select(query) == expected
    data = await db.store.select(f"SELECT ?o WHERE {{ GRAPH {graph} {{ ?s ?p ?o }} }}")
    assert "hidden" not in str(data) and "http://pulsar" not in str(data)
    await db.store.update(f"DELETE WHERE {{ GRAPH {graph} {{ ?s ?p ?o }} }}")
    assert not await db.store.select(query)
    await install(db)
    assert await db.store.select(query) == expected
    await db.delete(assignment)
    await db.commit()
    assert not await db.store.select(query)


async def test_query_typed_topology(db_session):
    from rdflib import RDFS

    from app.models import TopicStats
    from app.ontology.observations import Topology
    from app.ontology.vocabulary import XSD, term
    from app.repositories.stats import Measurements
    from app.worker.tasks.stats_collection import _clients

    db = db_session
    env = Environment(name="local", admin_url="http://pulsar")
    db.add(env)
    await db.commit()
    stats = Measurements(db, env.id)
    rows = [
        TopicStats(
            environment_id=env.id,
            tenant="public",
            namespace="default",
            topic=f"demo-{n}",
            msg_rate_in=n + 0.25,
            backlog_size=n,
        )
        for n in range(65)
    ]
    info = _clients(
        {
            "publishers": [{"producerName": "source", "address": "private"}],
            "subscriptions": {"orders": {"consumers": [{"consumerName": "target"}]}},
        }
    )
    info.update(schema=("AVRO", "7"), broker="localhost:8080")
    topology = Topology(
        clusters={"public": ["c"]}, brokers={"c": ["localhost:8080"]}, topics={rows[-1].id: info}
    )
    await stats.publish(TopicStats, rows, topology=topology, verify=True)
    actual = await stats.latest(TopicStats)
    assert {r.id: r for r in actual} == {r.id: r for r in rows}
    refs = await db.store.select(
        f"SELECT ?g WHERE {{ GRAPH {stats.catalog} {{ ?b {RDFS.seeAlso.n3()} ?g }} }}"
    )
    graph = f"<{refs[0]['g']}>"
    assert graph.startswith(db.store.graph("batch/")[:-1])
    matches = await db.store.select(f"""SELECT ?source ?target ?format ?rate (DATATYPE(?rate) AS ?dt)
        WHERE {{ GRAPH {graph} {{
        ?c {term("hasBroker")} ?broker . ?broker {term("hostsTopic")} ?topic .
        ?c {term("hasTenant")} ?tenant . ?tenant {term("hasNamespace")} ?ns . ?ns {term("hasTopic")} ?topic .
        ?topic {term("hasProducer")} ?p . ?p {term("name")} ?source .
        ?topic {term("hasSubscription")} ?sub . ?sub {term("hasConsumer")} ?client .
        ?client {term("name")} ?target . ?topic {term("hasSchema")} ?schema . ?schema {term("schemaType")} ?format .
        ?topic {term("hasSample")} ?sample . ?sample {term("msgRateIn")} ?rate .
        FILTER (?rate > 64)
    }} }}""")
    assert matches == [
        {
            "source": "source",
            "target": "target",
            "format": "AVRO",
            "rate": "64.25",
            "dt": XSD + "double",
        }
    ]
    assert not await db.store.select(
        f"SELECT ?s WHERE {{ GRAPH {graph} {{ ?s <urn:pc:sample> ?data }} }}"
    )
    await stats.publish(TopicStats, [], verify=True)
    assert await stats.latest(TopicStats) == []
    assert (await stats.cleanup(0))["topic_stats"] == 65
