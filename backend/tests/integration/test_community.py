"""Contract tests against an isolated, unmodified IndentiaDB Community image."""

import asyncio
from datetime import UTC, datetime, timedelta

import pytest

from app.core.database import Conflict, GraphSession
from app.models import (
    Aggregation,
    ApiToken,
    BrokerStats,
    Environment,
    Notification,
    NotificationChannel,
    NotificationDelivery,
    OIDCProvider,
    PermissionAction,
    ResourceLevel,
    Role,
    RolePermission,
    Session,
    SubscriptionStats,
    TopicStats,
    User,
    UserRole,
)
from app.repositories.audit import AuditRepository
from app.repositories.notification_delivery import NotificationDeliveryRepository
from app.repositories.stats import Measurements
from app.repositories.user_role import UserRoleRepository
from app.services.environment import EnvironmentService
from app.worker.tasks.aggregation import _compute_aggregations_async


async def provision(db, name="local"):
    return await EnvironmentService(db).create_environment(
        name=name, admin_url="http://pulsar:8080", validate_connectivity=False
    )


async def test_environment_api(async_client):
    response = await async_client.post(
        "/api/v1/environment",
        json={"name": "local", "admin_url": "http://pulsar:8080", "validate_connectivity": False},
    )
    assert response.status_code == 201, response.text
    result = await async_client.get("/api/v1/environment/all")
    assert result.status_code == 200 and result.json()["environments"][0]["name"] == "local"
    response = await async_client.delete("/api/v1/environment/local")
    assert response.status_code in (200, 204), response.text
    assert (await async_client.get("/api/v1/environment/all")).json() == {
        "environments": [],
        "total": 0,
    }


async def test_role_replacement_and_cascade(db_session):
    db = db_session
    a, b = await provision(db), await provision(db, "second")
    user = User(email="read@example.org", issuer="example", subject="u")
    db.add(user)
    role = db.first(Role, environment_id=a.id, name="superuser")
    db.add(UserRole(user_id=user.id, role_id=role.id))
    db.add(
        OIDCProvider(
            environment_id=a.id,
            issuer_url="https://issuer",
            client_id="x",
            group_role_mappings={"test": "superuser"},
        )
    )
    await db.commit()
    async with GraphSession() as fresh:
        repo = UserRoleRepository(fresh)
        assert await repo.check_permission(
            user.id, a.id, PermissionAction.read, ResourceLevel.topic
        )
        assert not await repo.check_permission(
            user.id, b.id, PermissionAction.read, ResourceLevel.topic
        )
        await fresh.delete(fresh.get(Environment, a.id))
        await fresh.commit()
    await db.load()
    assert db.all(UserRole) == [] and db.all(OIDCProvider) == []
    assert db.find(RolePermission, role_id=role.id) == []
    assert db.find(Role, environment_id=b.id)


async def test_concurrent_commit_and_rollback(db_session):
    db_session.add(Environment(name="old", admin_url="http://pulsar"))
    await db_session.commit()
    async with GraphSession() as second:
        for i, s in enumerate([db_session, second]):
            s.first(Environment).name = f"new{i}"
        results = await asyncio.gather(db_session.commit(), second.commit(), return_exceptions=True)
        assert results.count(None) == 1 and sum(isinstance(e, Conflict) for e in results) == 1
    await db_session.rollback()
    assert db_session.first(Environment).name in ("new0", "new1")
    db_session.first(Environment).name = "reverted"
    await db_session.rollback()
    assert not db_session.find(Environment, name="reverted")


async def test_audit_filters_and_retention(db_session):
    repo = AuditRepository(db_session)
    special = 'with "quotes", \\ slash\n🪶'
    e = await repo.create_event("read", "topic", special, "ok", {"user_id": "actor"})
    await repo.create_event("write", "namespace", "other", "ok")
    await db_session.commit()
    assert (await repo.get_by_id(e.id)).resource_id == special
    assert [r.id for r in await repo.get_events(user_id="actor", resource_id=special)] == [e.id]
    assert await repo.count_by_action() == {"read": 1, "write": 1}
    assert await repo.count_events(start_time=e.timestamp - timedelta(seconds=1)) == 2
    assert await repo.delete_before(datetime.now(UTC) + timedelta(seconds=10)) == 2
    assert await repo.get_events() == []


async def test_notifications_and_credentials(db_session):
    db = db_session
    user = User(email="test@example.org", issuer="example", subject="user")
    db.add(user)
    db.add(
        Session(
            user_id=user.id,
            access_token_hash="fixture",
            expires_at=datetime.now(UTC) + timedelta(days=1),
        )
    )
    db.add(ApiToken(user_id=user.id, name="example", token_hash="fixture", token_prefix="prefix"))
    n = Notification(type="broker", severity="warning", title="title", message='é\n"test"\\')
    c = NotificationChannel(name="alerts", channel_type="email", config_encrypted="fixture")
    db.add(n)
    db.add(c)
    repo = NotificationDeliveryRepository(db)
    d = await repo.create(notification_id=n.id, channel_id=c.id)
    await db.commit()
    await db.load()
    assert db.get(Notification, n.id).message == n.message
    assert await repo.mark_sent(d.id)
    await db.commit()
    await db.load()
    assert db.get(NotificationDelivery, d.id).attempts == 1
    await repo.create(notification_id=n.id, channel_id=c.id)
    with pytest.raises(Conflict):
        await db.commit()
    await db.rollback()
    await db.delete(db.get(User, user.id))
    await db.delete(db.get(Notification, n.id))
    await db.commit()
    await db.load()
    assert db.all(NotificationDelivery) == db.all(Session) == db.all(ApiToken) == []


async def test_measurements_and_retention(db_session):
    db = db_session
    env = await provision(db)
    other = await provision(db, "other")
    await db.commit()
    stats = Measurements(db, env.id)
    for target, rate in [(env, 1), (other, 25), (env, 3)]:
        await Measurements(db, target.id).publish(
            TopicStats,
            [
                TopicStats(
                    environment_id=target.id,
                    tenant="a",
                    namespace=ns,
                    topic="same",
                    msg_rate_in=rate,
                )
                for ns in ("n1", "n2")
            ],
        )
    await stats.publish(
        SubscriptionStats,
        [
            SubscriptionStats(
                environment_id=env.id,
                tenant="a",
                namespace="n1",
                topic="same",
                subscription="s",
                msg_backlog=5,
            )
        ],
    )
    await stats.publish(
        BrokerStats, [BrokerStats(environment_id=env.id, broker_url="http://broker")]
    )
    assert await _compute_aggregations_async() == 3
    total = next(r for r in await stats.latest(Aggregation) if r.aggregation_type == "tenant")
    assert (total.total_backlog, total.topic_count, total.total_msg_rate_in) == (5, 2, 6)
    assert (await stats.cleanup(0))["topic_stats"] == 6
    async with GraphSession() as fresh:
        assert await Measurements(fresh, env.id).latest(TopicStats) == []


async def test_partial_import_is_never_served(db_session):
    from app.core.indentiadb import StoreError

    store = db_session.store
    marker = store.iri("import")
    await store.update(f'INSERT DATA {{ GRAPH {marker} {{ {marker} <urn:pc:status> "loading" }} }}')
    with pytest.raises(StoreError, match="not been verified"):
        async with GraphSession():
            pytest.fail("An incomplete namespace was opened")


async def test_paged_control_graph_and_revoked_session(db_session):
    from app.repositories.session import SessionRepository

    db = db_session
    for i in range(150):
        db.add(User(email=f"{i}@example.org", subject=str(i), issuer="example", theme_mode=None))
    user = db.first(User)
    session = Session(
        user_id=user.id,
        access_token_hash="example",
        expires_at=datetime.now(UTC) + timedelta(days=1),
    )
    db.add(session)
    await db.commit()
    await db.load()
    assert len(db.all(User)) == 150
    assert db.get(User, user.id).theme_mode is None
    repo = SessionRepository(db)
    assert await repo.get_valid_session("example")
    await repo.revoke(session.id)
    await db.commit()
    await db.load()
    assert await repo.get_valid_session("example") is None


async def test_namespace_sync_only_replaces_explicit_broker_grants(db_session):
    from unittest.mock import Mock

    from app.services.pulsar_auth import PulsarAuthService
    from app.services.rbac_sync import RbacSyncService

    db = db_session
    a, b = await provision(db), await provision(db, "other")
    broker = Mock(spec=PulsarAuthService)
    sync = RbacSyncService(db, broker, a)
    other = RbacSyncService(db, broker, b)
    await sync.set_console_permission("public", "one", "reader", ["consume", "produce"])
    await sync.set_console_permission("public", "two", "reader", ["consume"])
    await other.set_console_permission("public", "one", "reader", ["produce"])
    await db.commit()
    await db.load()
    assert await sync.get_console_permissions("public", "one") == {"reader": ["consume", "produce"]}
    await sync.set_console_permission("public", "one", "reader", ["consume"])
    with pytest.raises(ValueError):
        await sync.set_console_permission("public", "one", "reader", ["unsupported"])
    assert await sync.get_console_permissions("public", "one") == {"reader": ["consume"]}
    await sync.remove_console_permission("public", "one", "reader")
    await db.commit()
    await db.load()
    assert await sync.get_console_permissions("public", "one") == {}
    assert await sync.get_console_permissions("public", "two") == {"reader": ["consume"]}
    assert await other.get_console_permissions("public", "one") == {"reader": ["produce"]}
    assert db.find(RolePermission, role_id=db.first(Role, name="superuser", environment_id=a.id).id)
    assert not broker.mock_calls


async def test_storage_outage_does_not_fall_back_to_an_empty_database(async_client, monkeypatch):
    from app.core.indentiadb import IndentiaDB, StoreError

    async def unavailable(*_args):
        raise StoreError("Test database offline")

    monkeypatch.setattr(IndentiaDB, "select", unavailable)
    response = await async_client.get("/api/v1/environment/all")
    assert response.status_code == 503
    assert response.json() == {"detail": "IndentiaDB unavailable"}
    assert (await async_client.get("/health")).status_code == 200
