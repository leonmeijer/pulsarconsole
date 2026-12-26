import hashlib
import json
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import httpx
import pytest
from fastapi import HTTPException, Response

from app.api.v1.event_catalog import compare, event_catalog
from app.config import settings
from app.models import SubscriptionStats
from app.services.event_catalog import read_catalog
from app.services.message_producer import Message, read_schema, validate_message

ADMIN = "http://broker.test"
PATH = "sales/shop/orders"


@pytest.fixture
def catalog(tmp_path, monkeypatch):
    file = tmp_path / "catalog.json"
    monkeypatch.setattr(settings, "event_catalog_path", str(file))
    file.write_text(
        json.dumps(
            {
                "version": "1",
                "environment": "sample",
                "preview": False,
                "digest": "a" * 64,
                "adminUrl": ADMIN,
                "schemas": {"v1": {"type": "object", "required": ["id"]}},
                "topics": [
                    {
                        "id": "orders",
                        "topic": "persistent://" + PATH,
                        "schemaId": "v1",
                        "owner": "ops",
                        "producers": ["app"],
                        "subscriptions": [
                            {"module": "stock", "name": "inventory", "required": True}
                        ],
                    }
                ],
            }
        )
    )
    return file


async def test_scope_and_invalid_document(catalog):
    with pytest.raises(HTTPException) as exc:
        await event_catalog(SimpleNamespace(is_global_admin=False), None, Response())
    assert exc.value.status_code == 403
    assert read_catalog("http://other") is None
    catalog.write_text("{}")
    with pytest.raises(HTTPException) as exc:
        read_catalog(ADMIN)
    assert exc.value.status_code == 503


@pytest.mark.usefixtures("catalog")
def test_unknown_stale_and_waiting_are_distinct():
    contract = read_catalog(ADMIN)

    def reader(samples):
        return compare(contract, [], samples)["topics"][0]["subscriptions"][0]

    assert reader([])["status"] == "Unknown"
    sample = SubscriptionStats(
        environment_id=uuid4(),
        tenant="sales",
        namespace="shop",
        topic="orders",
        subscription="inventory",
        msg_backlog=8,
        consumer_count=0,
    )
    assert reader([sample])["status"] == "Waiting"
    sample.collected_at = datetime.now(UTC) - timedelta(hours=1)
    assert reader([sample])["status"] == "Stale"
    assert "backlog" not in reader([sample])


def test_scalers_resolve_only_contracted_readers(catalog):
    document = json.loads(catalog.read_text())
    target = {"route": "orders", "subscription": "inventory"}
    document["scalers"] = {"shop/stock": [target]}
    catalog.write_text(json.dumps(document))
    result = compare(read_catalog(ADMIN), [], [])
    assert result["topics"][0]["subscriptions"][0]["scalers"] == ["shop/stock"]
    target["subscription"] = "other"
    catalog.write_text(json.dumps(document))
    with pytest.raises(HTTPException) as exc:
        read_catalog(ADMIN)
    assert exc.value.status_code == 503


def test_shared_service_url_requires_matching_namespace(catalog, monkeypatch):
    document = json.loads(catalog.read_text())
    document.update(tenant="demo", environment="demo-system")
    uri = "persistent://sales/shop/orders" + "-worker-DLQ" * 150
    document["quarantine"] = [
        {
            "topic": "orders(-worker-DLQ)x150",
            "topicSha256": hashlib.sha256(uri.encode()).hexdigest(),
            "reason": "DLQ",
        }
    ]
    catalog.write_text(json.dumps(document))
    for namespace in (None, "other-system"):
        monkeypatch.setattr(settings, "event_catalog_environment", namespace)
        with pytest.raises(HTTPException) as exc:
            read_catalog(ADMIN)
        assert exc.value.status_code == 503
    monkeypatch.setattr(settings, "event_catalog_environment", "demo-system")
    sample = SimpleNamespace(
        tenant="sales",
        namespace="shop",
        topic=uri.rsplit("/", 1)[1],
        collected_at=datetime.now(UTC),
    )
    assert compare(read_catalog(ADMIN), [sample], [])["unregistered"] == []
    sample.topic += "-other"
    assert compare(read_catalog(ADMIN), [sample], [])["unregistered"] == [uri + "-other"]


@pytest.mark.usefixtures("catalog")
async def test_catalog_schema_only_fills_unbound_topics(monkeypatch):
    saved = AsyncMock(return_value=None)
    monkeypatch.setattr("app.services.message_producer.TopicSchemas.get", saved)

    def broker(request):
        if request.url.path.endswith("/partitions"):
            return httpx.Response(200, json={"partitions": 0})
        return httpx.Response(404, json={"reason": "Schema not found"})

    async with httpx.AsyncClient(base_url=ADMIN, transport=httpx.MockTransport(broker)) as client:
        pulsar = SimpleNamespace(
            _get_client=AsyncMock(return_value=client), admin_url=ADMIN, environment_id=str(uuid4())
        )
        db = SimpleNamespace(store=SimpleNamespace(iri=str))
        info = await read_schema(pulsar, PATH, db)
        assert info.contract_schema and not info.console_schema
        with pytest.raises(HTTPException):
            await validate_message(info, Message(payload="{}", mode="json", revision=info.revision))
        saved.return_value = '{"type":"string"}'
        local = await read_schema(pulsar, PATH, db)
        assert local.console_schema and not local.contract_schema
        assert local.revision != info.revision


def test_unconfirmed_routes_never_provide_schemas(catalog):
    document = json.loads(catalog.read_text())
    document["topics"][0]["registration"] = "observed"
    catalog.write_text(json.dumps(document))
    with pytest.raises(HTTPException) as exc:
        read_catalog(ADMIN)
    assert exc.value.status_code == 503
