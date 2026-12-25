"""Migration-only code is loaded from the checkout, never bundled with the API."""

import json
from pathlib import Path
from uuid import uuid4

import pytest
from httpx import ASGITransport, AsyncClient

from app.config import settings
from app.core.database import GraphSession
from app.core.indentiadb import StoreError
from app.core.security import encrypt_value
from app.models import (
    AuditEvent,
    Environment,
    Notification,
    NotificationChannel,
    NotificationDelivery,
)


@pytest.fixture
def tool(request, tmp_path, monkeypatch):
    request.getfixturevalue("isolated_ce")
    monkeypatch.syspath_prepend(str(Path(__file__).resolve().parents[3] / "migration"))
    import wizard

    monkeypatch.setattr(wizard, "SNAPSHOT", tmp_path / "snapshot")
    monkeypatch.setattr(settings, "indentiadb_import_id", None)
    monkeypatch.setattr(settings, "indentia_tenant_slug", None)
    monkeypatch.setattr(settings, "encryption_key", "fixture-key")
    monkeypatch.setenv("ENCRYPTION_KEY", "fixture-key")
    monkeypatch.setenv("MIGRATION_PORT", "8791")
    return wizard


def snapshot(tool, rows):
    models = tool.table_models()
    counts = dict.fromkeys(models, 0)
    lines = ["008_notification_channels"]
    for row in rows:
        table = next(name for name, model in models.items() if isinstance(row, model))
        lines.append(json.dumps([table, False, row.model_dump(mode="json")]))
        counts[table] += 1
    tool.SNAPSHOT.write_text("\n".join([*lines, json.dumps(counts)]) + "\n")
    return tool.Upgrade("dump", "003", "test-" + uuid4().hex)


async def test_guarded_web_import_and_activation(tool):
    env = Environment(
        name="Private", admin_url="http://broker", token_encrypted=encrypt_value("test")
    )
    audit = AuditEvent(action="read", resource_type="topic", resource_id="é", status="ok")
    upgrade = snapshot(tool, [env, audit])
    url = "http://127.0.0.1:8791"
    async with AsyncClient(transport=ASGITransport(app=tool.web(upgrade)), base_url=url) as client:
        assert (await client.post("/run/analyze")).status_code == 403
        client.headers["origin"] = url
        assert (await client.post("/run/import")).status_code == 400
        client.headers["x-confirm-offline"] = "yes"
        assert (await client.post("/run/import")).status_code == 409
        report = (await client.post("/run/analyze")).json()
        assert report["status"] == "compatible" and "activation" not in report
        async with GraphSession() as session:
            await tool.check_empty(session)
        report = (await client.post("/run/import")).json()
        assert report["status"] == "verified"
        assert report["counts"] == report["verifiedCounts"]
        assert report["counts"]["audit_events"] == 1
        assert "Private" not in json.dumps(report)
        assert env.token_encrypted not in json.dumps(report)
        assert (await client.post("/run/import")).status_code == 409
    active = report["activation"]["services"]["api"]["environment"]
    assert active["INDENTIADB_IMPORT_ID"] == settings.indentiadb_import_id
    async with GraphSession() as session:
        assert session.get(Environment, env.id).token_encrypted == env.token_encrypted
        with pytest.raises(ValueError):
            await tool.check_empty(session)
    settings.indentia_tenant_slug = "other-tenant"
    with pytest.raises(StoreError):
        async with GraphSession():
            pass
    settings.indentia_tenant_slug = None
    settings.indentiadb_import_id = str(uuid4())
    with pytest.raises(StoreError):
        async with GraphSession():
            pass


@pytest.mark.parametrize("reason", ["key", "pending", "truncated", "totals", "relationship"])
async def test_failed_checks_leave_ce_empty(tool, reason):
    channel = NotificationChannel(
        name="alerts", channel_type="webhook", config_encrypted=encrypt_value("{}")
    )
    message = Notification(type="test", severity="info", title="alert", message="body")
    rows = [channel, message]
    if reason == "key":
        settings.encryption_key = "wrong-key"
    if reason in ("pending", "relationship"):
        rows.append(
            NotificationDelivery(
                notification_id=message.id,
                channel_id=channel.id if reason == "pending" else uuid4(),
            )
        )
    upgrade = snapshot(tool, rows)
    if reason == "truncated":
        tool.SNAPSHOT.write_text(tool.SNAPSHOT.read_text().rsplit("\n", 2)[0])
    if reason == "totals":
        lines = tool.SNAPSHOT.read_text().splitlines()
        totals = json.loads(lines[-1])
        totals["users"] += 1
        tool.SNAPSHOT.write_text("\n".join([*lines[:-1], json.dumps(totals)]))
    await upgrade.run("analyze")
    assert upgrade.report["status"] == "blocked" and "activation" not in upgrade.report
    assert channel.config_encrypted not in json.dumps(upgrade.report)
    async with GraphSession() as session:
        await tool.check_empty(session)


async def test_fresh_namespace_cannot_overwrite_existing_tenant_graph(tool):
    settings.indentia_tenant_slug = "tenant-" + uuid4().hex
    async with GraphSession() as session:
        graph = session.store.graph("access")
        await session.store.update(
            f'INSERT DATA {{ GRAPH {graph} {{ <urn:test> <urn:value> "existing" }} }}'
        )
    upgrade = snapshot(tool, [Environment(name="Test", admin_url="http://broker")])
    await upgrade.run("analyze")
    assert upgrade.report["status"] == "blocked"
    assert "already contains data" in upgrade.report["error"]
    async with GraphSession() as session:
        assert not session.all(Environment)
        assert await session.store.select(
            f"SELECT ?v WHERE {{ GRAPH {graph} {{ <urn:test> <urn:value> ?v }} }}"
        ) == [{"v": "existing"}]


async def test_interrupted_import_remains_inaccessible(tool):
    upgrade = snapshot(tool, [Environment(name="Test", admin_url="http://broker")])
    await upgrade.run("analyze")
    assert upgrade.report["status"] == "compatible"
    tool.SNAPSHOT.write_text("invalid\n")
    await upgrade.run("import")
    assert upgrade.report["status"] == "failed" and "activation" not in upgrade.report
    with pytest.raises(StoreError, match="not been verified"):
        async with GraphSession():
            pass
