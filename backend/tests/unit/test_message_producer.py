"""Contract tests for the topic composer. No real model, broker or credentials needed."""

import json
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import httpx
import pytest
from fastapi import HTTPException

from app.api.v1 import producer
from app.services import message_producer as service
from app.services.message_validation import check_schema, validate

RECORD = '{"type":"record","name":"Event","fields":[{"name":"id","type":"int"}]}'
SPEC = '{"type":"object","properties":{"id":{"type":"integer"}},"required":["id"]}'
PATH = "public/default/orders"


def schema(kind="JSON", definition=RECORD):
    return service.TopicSchema(
        type=kind, version=3, definition=definition, ai_enabled=False, revision="v3"
    )


@pytest.mark.parametrize("kind", ["AVRO", "JSON"])
async def test_registered_schema_cannot_be_bypassed(kind):
    info = schema(kind)
    msg = service.Message(payload='{"id":42}', revision="v3", mode="json")
    assert await service.validate_message(info, msg) == 9
    for changes in ({"mode": "text"}, {"json_schema": "{}"}, {"payload": '{"id":"bad"}'}):
        with pytest.raises(HTTPException) as exc:
            await service.validate_message(info, msg.model_copy(update=changes))
        assert exc.value.status_code == 422


@pytest.mark.parametrize(
    "invalid",
    [
        "{}",
        '{"id":true}',
        '{"id":"42"}',
        '{"id":0,"id":1}',
        '{"id":NaN}',
        '{"id":1e9999}',
    ],
)
def test_custom_and_registered_schema_reject_invalid_values(invalid):
    for spec, registered in [(SPEC, False), (RECORD, True)]:
        with pytest.raises(ValueError):
            validate(invalid, spec, registered)


def test_nested_record_and_schema_references():
    sequence = RECORD.replace('"type":"int"', '"type":{"type":"array","items":"int"}')
    validate('{"id":[1,2]}', sequence, True)
    with pytest.raises(ValueError, match=r"id\[1\]"):
        validate('{"id":[1,false]}', sequence, True)
    validate("4", '{"$defs":{"n":{"type":"integer"}},"$ref":"#/$defs/n"}', False)


def test_saved_schema_accepts_local_and_recursive_references_only():
    check_schema(
        {
            "$defs": {"id": {"type": "integer"}},
            "properties": {"id": {"$ref": "#/$defs/id"}, "child": {"$ref": "#"}},
        }
    )
    for ref in ("#/$defs/missing", "https://example.invalid/schema"):
        with pytest.raises(ValueError, match="resolve locally"):
            check_schema({"properties": {"id": {"$ref": ref}}})


async def test_schemaless_and_unsupported_formats():
    msg = service.Message(payload="café", revision="v3", mode="text")
    assert await service.validate_message(schema("NONE", None), msg) == 5
    with pytest.raises(HTTPException, match="unsupported"):
        await service.validate_message(schema("PROTOBUF", None), msg)
    external = msg.model_copy(
        update={
            "mode": "json",
            "payload": "1",
            "json_schema": '{"$ref":"https://example.invalid/x"}',
        }
    )
    with pytest.raises(HTTPException, match="local references"):
        await service.validate_message(schema("NONE", None), external)


async def test_approval_is_scoped_to_environment_and_topic(monkeypatch):
    env = SimpleNamespace(id=uuid4(), is_active=True, rbac_enabled=True)
    user = SimpleNamespace(id=uuid4(), is_global_admin=False)
    roles = AsyncMock()
    roles.has_role_by_name.return_value = False
    roles.check_permission.return_value = False
    repo = AsyncMock()
    repo.get_by_id.return_value = env
    monkeypatch.setattr(producer, "EnvironmentRepository", lambda _: repo)
    monkeypatch.setattr(producer, "UserRoleRepository", lambda _: roles)
    args = ("public", "default", "orders", user, None, SimpleNamespace(environment_id=env.id))
    with pytest.raises(HTTPException) as exc:
        await producer.authorize_topic(*args)
    assert exc.value.status_code == 403
    roles.check_permission.assert_awaited_once_with(
        user.id, env.id, producer.PermissionAction.produce, producer.ResourceLevel.topic, PATH
    )
    roles.check_permission.return_value = True
    assert await producer.authorize_topic(*args) == PATH
    roles.check_permission.return_value = False
    with pytest.raises(HTTPException) as denied:
        await producer.authorize_schema(*args)
    assert denied.value.status_code == 403
    roles.check_permission.assert_awaited_with(
        user.id, env.id, producer.PermissionAction.write, producer.ResourceLevel.topic, PATH
    )


async def test_publish_checks_current_schema_and_audits_metadata_only(monkeypatch):
    send = AsyncMock(return_value="1:2:3")
    audit = AsyncMock()
    monkeypatch.setattr(producer, "publish", send)
    monkeypatch.setattr(producer, "read_schema", AsyncMock(return_value=schema()))
    msg = service.Message(payload='{"id":42}', mode="json", revision="v3")
    for changes, status in [({"revision": "v2"}, 409), ({"payload": "{}"}, 422)]:
        with pytest.raises(HTTPException) as exc:
            await producer.send(PATH, None, None, msg.model_copy(update=changes), audit, {})
        assert exc.value.status_code == status
    send.assert_not_awaited()
    assert await producer.send(PATH, None, None, msg, audit, {}) == {"message_id": "1:2:3"}
    send.assert_awaited_once()
    assert msg.payload not in str(audit.log_create.call_args)


async def test_draft_only_sends_requested_context(monkeypatch):
    for name in ("OPENAI_BASE_URL", "OPENAI_MODEL", "OPENAI_API_KEY"):
        monkeypatch.delenv(name, raising=False)
    assert not service.ai_enabled()
    request = service.DraftRequest(prompt="an event", mode="json", revision="v3")
    info = schema()
    with pytest.raises(HTTPException) as exc:
        await service.generate_draft(info, request)
    assert exc.value.status_code == 503
    monkeypatch.setenv("OPENAI_BASE_URL", "http://model.test/v1/")
    monkeypatch.setenv("OPENAI_MODEL", "test-model")
    assert service.ai_enabled()
    info.ai_enabled = True

    def answer(call):
        assert str(call.url) == "http://model.test/v1/chat/completions"
        content = json.loads(call.content)
        assert content["model"] == "test-model"
        assert json.loads(content["messages"][1]["content"]) == {
            "instructions": "an event",
            "schema": RECORD,
        }
        return httpx.Response(200, json={"choices": [{"message": {"content": '{"id":42}'}}]})

    client = httpx.AsyncClient(transport=httpx.MockTransport(answer))
    monkeypatch.setattr(httpx, "AsyncClient", lambda **_: client)
    assert await service.generate_draft(info, request) == '{"id":42}'


async def test_missing_acknowledgement_is_never_retried():
    calls = []

    def broker(request):
        calls.append(request)
        assert json.loads(request.content)["schemaVersion"] == 3
        return httpx.Response(200, json={"messagePublishResults": [{"errorCode": 1}]})

    async with httpx.AsyncClient(
        base_url="http://broker.test", transport=httpx.MockTransport(broker)
    ) as client:
        pulsar = SimpleNamespace(_get_client=AsyncMock(return_value=client))
        msg = service.Message(payload='{"id":42}', mode="json", revision="v3")
        with pytest.raises(HTTPException, match="acknowledge"):
            await service.publish(pulsar, PATH, schema(), msg)
    assert len(calls) == 1


async def test_schema_generation_uses_selected_context_and_validates_proposals(monkeypatch):
    monkeypatch.setenv("OPENAI_BASE_URL", "https://model.test/v1")
    monkeypatch.setenv("OPENAI_MODEL", "test-model")
    monkeypatch.setenv("OPENAI_API_KEY", "fixture-key")
    monkeypatch.delenv("OPENAI_CA_BUNDLE", raising=False)
    info = schema("NONE", None)
    request = service.SchemaDraftRequest(revision="v3", prompt="Een geheel getal")
    with pytest.raises(HTTPException) as exc:
        await service.generate_schema(info, request)
    assert exc.value.status_code == 503
    info.ai_enabled = True

    def answer(call):
        assert str(call.url) == "https://model.test/v1/chat/completions"
        assert call.headers["authorization"] == "Bearer fixture-key"
        body = json.loads(call.content)
        assert body["response_format"] == {"type": "json_object"}
        assert body["model"] == "test-model"
        assert json.loads(body["messages"][1]["content"]) == {
            "instructions": request.prompt,
            "schema": None,
        }
        return httpx.Response(200, json={"choices": [{"message": {"content": SPEC}}]})

    client = httpx.AsyncClient(transport=httpx.MockTransport(answer))
    monkeypatch.setattr(httpx, "AsyncClient", lambda **_: client)
    assert await service.generate_schema(info, request) == SPEC

    for invalid in ("not json", '{"id":5}', '{"type":"bad"}', '{"$ref":"#/missing"}'):
        monkeypatch.setattr(service, "completion", AsyncMock(return_value=invalid))
        with pytest.raises(HTTPException) as exc:
            await service.generate_schema(info, request)
        assert exc.value.status_code == 502
