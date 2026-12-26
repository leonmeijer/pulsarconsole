"""Broker contracts for persistent and scalable topics."""

import json
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import httpx
import pytest
from fastapi import HTTPException

from app.api.v1 import brokers, producer, scalable_topics
from app.core.exceptions import PulsarConnectionError, ValidationError
from app.schemas.topic import TopicDetailResponse, TopicResponse
from app.services.pulsar_admin import PulsarAdminService
from app.services.topic import TopicService

BASE = "/admin/v2/scalable/public/default"
TOPIC = "topic://public/default/orders.v2"


async def test_connected_broker_flags_distinguish_missing_and_false():
    service = AsyncMock()
    service.pulsar.get_broker_version.return_value = "4.2.4"
    service.get_runtime_config.return_value = {
        "brokerDeleteInactiveTopicsEnabled": "false",
        "otherConfig": "internal",
    }
    assert await brokers.broker_capabilities(None, service) == {
        "version": "4.2.4",
        "delete_inactive": False,
        "close_inactive": None,
        "scalable": None,
    }


@pytest.mark.parametrize("expiration", [0, 60, None])
async def test_classic_activity_and_optional_expiry(expiration):
    def broker(request):
        if request.url.path.endswith("/subscriptionExpirationTime"):
            assert request.url.params["applied"] == "true"
            if expiration is None:
                return httpx.Response(404)
            return httpx.Response(200, json=expiration)
        if request.url.path.endswith("/properties"):
            return httpx.Response(200, json={"team": "sales", "description": "Order events"})
        if request.url.path.endswith("/stats"):
            return httpx.Response(
                200,
                json={
                    "topicCreationTimeStamp": 12,
                    "lastPublishTimeStamp": 0,
                    "subscriptions": {"read": {"msgBacklog": 6, "consumers": []}},
                },
            )
        return httpx.Response(200, json={})

    pulsar = PulsarAdminService(admin_url="http://broker", environment_id=str(uuid4()))
    async with httpx.AsyncClient(
        base_url="http://broker", transport=httpx.MockTransport(broker)
    ) as client:
        pulsar._client = client
        service = TopicService(MagicMock(), pulsar, AsyncMock())
        service.validate_topic_name("orders.v1")
        with pytest.raises(ValidationError):
            service.validate_topic_name("../orders")
        detail = TopicDetailResponse(**await service.get_topic("public", "default", "orders.v1"))
        assert detail.subscription_expiration_minutes == expiration
        assert detail.last_publish_ms is None and detail.created_at_ms == 12
        assert detail.description == "Order events"
        stats = await service._fetch_topic_stats(detail.full_name)
        row = TopicResponse(name="orders.v1", tenant="public", namespace="default", **stats)
        assert row.properties["team"] == "sales"
        assert row.consumer_count == 0 and row.subscription_count == 1 and row.msg_backlog == 6


async def test_scalable_contract_and_audit(monkeypatch):
    def broker(request):
        assert request.url.path.startswith(BASE)
        if request.method == "PUT":
            if request.url.path.endswith("/subscriptions/processor"):
                assert request.url.params["type"] == "QUEUE"
            else:
                assert request.url.path == BASE + "/orders.v2"
                assert request.url.params["numInitialSegments"] == "2"
                assert json.loads(request.content) == {"team": "sales"}
            return httpx.Response(204)
        if request.url.path == BASE:
            assert request.url.params.get_list("property") == ["team=sales", "tier=gold"]
            return httpx.Response(200, json=[TOPIC])
        if request.url.path.endswith("/stats"):
            return httpx.Response(
                200,
                json={
                    "autoScale": {},
                    "layout": {"segments": {"0": {"state": "ACTIVE"}}},
                    "msgRateIn": 4,
                    "msgRateOut": 1,
                    "storageSize": 128,
                    "subscriptions": {
                        "processor": {
                            "type": "QUEUE",
                            "msgBacklog": 11,
                            "consumers": [{"connected": False}, {"connected": True}],
                        }
                    },
                },
            )
        return httpx.Response(200, json={"properties": {"team": "sales"}})

    env = SimpleNamespace(id=uuid4(), is_active=True, rbac_enabled=True)
    repo = AsyncMock()
    repo.get_by_id.return_value = env
    monkeypatch.setattr(producer, "EnvironmentRepository", lambda _: repo)
    pulsar = PulsarAdminService(admin_url="http://broker", environment_id=str(env.id))
    audit = AsyncMock()
    args = (SimpleNamespace(is_global_admin=True), None, pulsar)
    async with httpx.AsyncClient(
        base_url="http://broker", transport=httpx.MockTransport(broker)
    ) as client:
        pulsar._client = client
        data = scalable_topics.CreateScalableTopic(
            name="orders.v2", initial_segments=2, properties={"team": "sales"}
        )
        result = await scalable_topics.create_scalable_topic(
            "public", "default", data, *args, audit, {}
        )
        assert result["full_name"] == TOPIC
        assert await scalable_topics.list_scalable_topics(
            "public", "default", *args, ["team=sales", "tier=gold"]
        ) == [TOPIC]
        sub = scalable_topics.CreateSubscription(name="processor", type="QUEUE")
        await scalable_topics.create_subscription(
            "public", "default", "orders.v2", sub, *args, audit, {}
        )
        assert audit.log_create.await_count == 2
        detail = await scalable_topics.scalable_topic("public", "default", "orders.v2", *args)
        assert detail["subscriptions"]["processor"]["consumers"] == 1
        assert detail["segments"]["0"]["state"] == "ACTIVE"
        with pytest.raises(HTTPException) as error:
            await scalable_topics.create_scalable_topic(
                "public",
                "default",
                data.model_copy(update={"name": "bad-partition-0"}),
                *args,
                audit,
                {},
            )
        assert error.value.status_code == 422


async def test_missing_scalable_api_is_distinct_from_empty_or_denied():
    pulsar = PulsarAdminService(admin_url="http://broker")
    pulsar._request = AsyncMock(
        side_effect=[
            httpx.Response(404),
            httpx.Response(200, json=[]),
            httpx.Response(403, request=httpx.Request("GET", "http://broker" + BASE)),
        ]
    )
    assert await pulsar.list_scalable_topics("public/default", []) is None
    assert await pulsar.list_scalable_topics("public/default", []) == []
    with pytest.raises(PulsarConnectionError):
        await pulsar.list_scalable_topics("public/default", [])
