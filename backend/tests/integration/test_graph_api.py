"""The graph browser only discloses approved, current, environment-scoped relationships."""

from fastapi import Response

from app.api.deps import get_current_approved_user
from app.api.v1.knowledge_graph import knowledge_graph
from app.main import app
from app.models import Environment, Role, TopicStats, User, UserRole
from app.repositories.stats import Measurements


async def test_graph_views(db_session, async_client):
    db = db_session
    a = Environment(name="visible", admin_url="http://pulsar", is_active=True)
    b = Environment(name="not-visible", admin_url="http://other")
    user = User(
        email="hidden@example.org", issuer="example", subject="hidden-claim", is_global_admin=True
    )
    db.add(user)
    for env in (a, b):
        db.add(env)
        role = Role(name=env.name + "-operator", environment_id=env.id)
        db.add(role)
        db.add(UserRole(user_id=user.id, role_id=role.id))
    await db.commit()
    for env, name in [(a, "retired"), (a, "orders"), (b, "private")]:
        await Measurements(db, env.id).publish(
            TopicStats,
            [
                TopicStats(
                    environment_id=env.id,
                    tenant="public",
                    namespace="default",
                    topic=name,
                    msg_rate_in=7.5,
                )
            ],
        )
    res = await async_client.get("/api/v1/knowledge-graph")
    assert res.status_code == 200 and res.headers["cache-control"] == "private, no-store"
    graph = res.json()
    assert graph["environment"] == "visible" and graph["sampled_at"]
    assert {node["name"] for node in graph["nodes"]} == {"public", "default", "orders"}
    topic = next(n for n in graph["nodes"] if n["kind"] == "Topic")
    assert float(topic["properties"]["msgRateIn"]) == 7.5
    assert {e["predicate"] for e in graph["edges"]} == {"hasNamespace", "hasTopic"}
    grants = await knowledge_graph(user, db, Response(), "access")
    assert {node.name for node in grants.nodes if node.kind == "Role"} == {"visible-operator"}
    assert "hidden" not in grants.model_dump_json()
    assert any(edge.predicate == "hasRole" for edge in grants.edges)
    await Measurements(db, a.id).publish(TopicStats, [])
    assert not (await knowledge_graph(user, db, Response())).nodes


async def test_reject_tenant_only_user(async_client):
    app.dependency_overrides[get_current_approved_user] = lambda: User(
        email="u@example.org", issuer="example", subject="u", is_global_admin=False
    )
    try:
        for view in ("access", "topology"):
            assert (
                await async_client.get("/api/v1/knowledge-graph?view=" + view)
            ).status_code == 403
    finally:
        del app.dependency_overrides[get_current_approved_user]
