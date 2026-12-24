import json

from app.core.events import EventBus
from app.services.cache import CacheService


async def test_cache_size_expiry_and_limits(monkeypatch):
    clock = [10.0]
    monkeypatch.setattr("app.services.cache.monotonic", lambda: clock[0])
    c = CacheService(budget=8)
    assert await c.set("one", "1", ttl=2)
    assert await c.set("two", "2", ttl=6)
    assert not await c.set("huge", "123456789")
    await c.check_rate_limit("a", limit=1)
    assert await c.check_rate_limit("a", limit=1) == (False, 2)
    assert await c.check_rate_limit("b", limit=1) == (True, 1)
    clock[0] += 2
    assert await c.get("one") is None
    assert await c.get("two") == "2"
    assert (await c.get_with_metadata("two"))["age_seconds"] == 2
    await c.set("xyz", "1234")
    assert await c.get("two") is None
    assert await c.delete_pattern("xy*") == 1
    assert await c.get_rate_limit_remaining("a", limit=1) == 0
    clock[0] += 59
    assert await c.check_rate_limit("a", limit=1) == (True, 1)


async def test_broadcast_slow_client_and_disconnect():
    bus = EventBus()
    async with bus.subscribe() as fast, bus.subscribe() as slow:
        for i in range(150):
            await bus.publish("TOPICS_UPDATED", {"number": i})
            assert json.loads(fast.get_nowait()) == {
                "type": "TOPICS_UPDATED",
                "data": {"number": i},
            }
        assert slow.full()
        assert json.loads(slow.get_nowait())["data"]["number"] == 22
    assert not bus.subscribers
