"""Regression tests for the standalone and managed Pulsar load report API."""

from unittest.mock import AsyncMock, patch

import httpx

from app.services.pulsar_admin import PulsarAdminService


async def test_standalone_without_load_manager() -> None:
    service = PulsarAdminService()
    response = httpx.Response(204)
    with patch.object(service, "_request", AsyncMock(return_value=response)) as request:
        assert await service.get_broker_load_report() == {}
        stats = await service.get_broker_stats()
        request.assert_awaited_with("GET", "/admin/v2/broker-stats/load-report")
    assert stats["numTopics"] == 0
    assert stats["cpu"] == {"usage": 0}


async def test_broker_load_keeps_reported_metrics() -> None:
    service = PulsarAdminService()
    response = httpx.Response(200, json={"numTopics": 12, "cpu": {"usage": 7.5}})
    with patch.object(service, "_request", AsyncMock(return_value=response)):
        stats = await service.get_broker_stats()
    assert stats["numTopics"] == 12
    assert stats["cpu"] == {"usage": 7.5}
