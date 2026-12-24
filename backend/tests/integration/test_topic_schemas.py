"""Exercise topic schema management against a real, disposable CE and a stub broker."""

from unittest.mock import AsyncMock
from uuid import uuid4

import httpx
import pytest

from app.api.v1 import producer
from app.core.indentiadb import Conflict
from app.models import Environment
from app.repositories.topic_schema import TopicSchemas
from app.services.pulsar_admin import PulsarAdminService

BASE = "/api/v1/tenants/public/namespaces/default/topics/orders/messages/compose"
SPEC = '{"type":"object","properties":{"id":{"type":"integer"}},"required":["id"]}'


@pytest.fixture
async def topic(db_session, monkeypatch):
    env = Environment(name="test", admin_url="http://broker", is_active=True)
    db_session.add(env)
    await db_session.commit()
    schema = {}

    def broker(request):
        assert request.method == "GET"
        if request.url.path.endswith("/partitions"):
            return httpx.Response(200, json={"partitions": 0})
        if schema:
            return httpx.Response(200, json=schema)
        return httpx.Response(404, json={"reason": "Schema not found"})

    async with httpx.AsyncClient(
        base_url="http://broker", transport=httpx.MockTransport(broker)
    ) as client:
        monkeypatch.setattr(PulsarAdminService, "_get_client", AsyncMock(return_value=client))
        yield schema


@pytest.mark.usefixtures("topic")
async def test_schema_lifecycle_and_validation(async_client, monkeypatch):
    publish = AsyncMock(return_value="ok")
    monkeypatch.setattr(producer, "publish", publish)
    endpoint = BASE + "/schema"
    original = (await async_client.get(endpoint)).json()
    assert original["type"] == "NONE"
    update = {"revision": original["revision"], "definition": SPEC}
    for invalid in ("{", '{"type":"unknown"}', '{"type":"integer","type":"string"}'):
        response = await async_client.put(endpoint, json={**update, "definition": invalid})
        assert response.status_code == 422
    saved = await async_client.put(endpoint, json=update)
    assert saved.status_code == 200, saved.text
    info = (await async_client.get(BASE)).json()
    assert info["console_schema"] and info["definition"] == SPEC
    assert info["revision"] != original["revision"]
    assert (await async_client.put(endpoint, json=update)).status_code == 409
    other = await async_client.get(BASE.replace("orders", "customers"))
    assert not other.json()["console_schema"]

    valid = {"revision": info["revision"], "mode": "json", "payload": '{"id":42}'}
    for override in ({"mode": "text"}, {"json_schema": "{}"}, {"payload": "{}"}):
        response = await async_client.post(BASE + "/publish", json={**valid, **override})
        assert response.status_code == 422
    publish.assert_not_awaited()
    assert (await async_client.post(BASE + "/validate", json=valid)).status_code == 200
    changed = await async_client.put(
        endpoint, json={"revision": info["revision"], "definition": '{"type":"string"}'}
    )
    assert changed.status_code == 200
    assert (await async_client.post(BASE + "/publish", json=valid)).status_code == 409
    publish.assert_not_awaited()
    removed = await async_client.put(
        endpoint, json={"revision": changed.json()["revision"], "definition": None}
    )
    assert removed.status_code == 200
    assert (await async_client.get(BASE)).json() == original


async def test_broker_schema_has_priority(async_client, topic):
    endpoint = BASE + "/schema"
    topic.update(type="STRING", version=1, data="")
    revision = (await async_client.get(endpoint)).json()["revision"]
    response = await async_client.put(endpoint, json={"revision": revision, "definition": SPEC})
    assert response.json()["console_schema"] and response.json()["type"] == "STRING"
    topic.update(type="JSON", version=2, data='{"type":"integer"}')
    info = (await async_client.get(BASE)).json()
    assert not info["console_schema"] and info["definition"] == topic["data"]
    update = {"revision": info["revision"], "definition": SPEC}
    assert (await async_client.put(endpoint, json=update)).status_code == 409


async def test_schema_isolation_and_concurrent_writes(db_session):
    first = TopicSchemas(db_session.store, str(uuid4()), "public/default/orders")
    second = TopicSchemas(db_session.store, str(uuid4()), "public/default/orders")
    await first.replace(None, SPEC)
    assert await second.get() is None
    with pytest.raises(Conflict):
        await first.replace(None, "{}")
    with pytest.raises(Conflict):
        await first.replace("{}", None)
    assert await first.get() == SPEC
    await first.clear()
    assert await first.get() is None


async def test_ai_proposal_never_saves_or_overrides_registry(async_client, topic, monkeypatch):
    from app.services import message_producer

    endpoint = BASE + "/schema"
    model = AsyncMock(return_value=SPEC)
    monkeypatch.setattr(message_producer, "completion", model)
    monkeypatch.setattr(message_producer, "ai_enabled", lambda: True)
    original = (await async_client.get(endpoint)).json()
    request = {"prompt": "Make id required", "revision": original["revision"], "definition": "{}"}
    response = await async_client.post(endpoint + "/draft", json=request)
    assert response.json() == {"definition": SPEC}
    assert model.await_args.args[2:] == ("Make id required", "{}")
    assert (await async_client.get(endpoint)).json() == original
    topic.update(type="AVRO", version=1, data="{}")
    assert (await async_client.post(endpoint + "/draft", json=request)).status_code == 409
    request["revision"] = (await async_client.get(endpoint)).json()["revision"]
    assert (await async_client.post(endpoint + "/draft", json=request)).status_code == 409
    model.assert_awaited_once()
