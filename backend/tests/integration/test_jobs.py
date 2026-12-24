"""Use an isolated CE namespace. No external notification is sent."""

from dataclasses import replace
from time import time
from unittest.mock import AsyncMock

import pytest

from app.core.database import GraphSession
from app.core.indentiadb import Conflict
from app.models.notification_channel import NotificationChannel
from app.models.notification_delivery import NotificationDelivery
from app.services.notification import NotificationService
from app.services.notification_channel import NotificationChannelService
from app.services.notification_dispatcher import DispatchResult, NotificationDispatcher
from app.worker.queue import LEASE_SECONDS, Job, Queue
from app.worker.scheduler import Schedule, Scheduler


async def test_job_claim_and_recovery(db_session):
    queue = Queue(db_session.store)
    job = Job("topics", 10)
    await queue.ensure(job)
    assert not await queue.claim(job, 9)
    lease = await queue.claim(job, 10)
    assert lease
    assert not await queue.claim(job, 10)
    async with GraphSession() as session:
        new = Queue(session.store)
        assert await new.list_jobs() == [lease]
        assert not await new.claim(lease, 11)
        takeover = await new.claim(lease, 10 + LEASE_SECONDS)
        assert takeover
        assert not await queue.replace(lease, None)
        assert await new.replace(takeover, None)
        assert not await new.list_jobs()


async def test_recurring_after_restart(db_session):
    q = Queue(db_session.store)
    task = AsyncMock(return_value=6)
    sched = Scheduler(q)
    sched.periodic = {"topics": Schedule(task, 30)}
    await q.ensure(Job("topics", 0))
    await sched.initialize()
    await sched.tick()
    assert task.await_count == 1
    (state,) = await q.list_jobs()
    assert state.last_success and state.due > time()
    other = Scheduler(q)
    other.periodic = sched.periodic
    await other.initialize()
    await other.tick()
    assert await q.list_jobs() == [state]
    assert task.await_count == 1


async def test_conflict_never_enqueues_delivery(db_session):
    async with GraphSession() as writer:
        writer.add(
            NotificationChannel(name="racer", channel_type="email", config_encrypted="fixture")
        )
        await writer.commit()
    db_session.add(
        NotificationChannel(name="mine", channel_type="email", config_encrypted="fixture")
    )
    with pytest.raises(Conflict):
        await NotificationService(db_session).create_notification(
            "broker", "warning", "title", "message"
        )
    assert await Queue(db_session.store).list_jobs() == []


@pytest.mark.parametrize("succeeds", [True, False])
async def test_delivery_retry_and_replay(db_session, monkeypatch, succeeds):
    db_session.add(
        NotificationChannel(name="enabled", channel_type="email", config_encrypted="fixture")
    )
    db_session.add(
        NotificationChannel(
            name="disabled", channel_type="email", config_encrypted="fixture", is_enabled=False
        )
    )
    await NotificationService(db_session).create_notification(
        "broker", "warning", "title", "message"
    )
    queue = Queue(db_session.store)
    (item,) = await queue.list_jobs()
    (record,) = db_session.all(NotificationDelivery)
    assert item == Job.delivery(record.id)
    sender = AsyncMock(
        side_effect=[DispatchResult(False, "timeout"), DispatchResult(True)]
        if succeeds
        else [DispatchResult(False, "timeout")] * 4
    )
    monkeypatch.setattr(NotificationDispatcher, "dispatch", sender)
    monkeypatch.setattr(NotificationChannelService, "get_decrypted_config", lambda *_: {})
    expected = 2 if succeeds else 4
    for attempt in range(expected):
        async with GraphSession() as fresh:
            scheduler = Scheduler(Queue(fresh.store))
            scheduler.periodic = {}
            await scheduler.initialize()
            (before,) = await queue.list_jobs()
            if attempt:
                assert before.due > time()
                assert await queue.replace(before, replace(before, due=0))
            await scheduler.tick()
    assert await queue.list_jobs() == []
    await db_session.load()
    entry = db_session.get(NotificationDelivery, record.id)
    assert entry.status == ("sent" if succeeds else "failed")
    assert entry.attempts == expected
    # Crash between storing the result and retiring the queue entry.
    await queue.ensure(item)
    await Scheduler(queue).tick()
    assert sender.await_count == expected
    assert await queue.list_jobs() == []


@pytest.mark.usefixtures("isolated_ce")
def test_websocket_delivery_and_disconnect(monkeypatch):
    from types import SimpleNamespace

    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from app.api.v1.ws import router
    from app.core.events import event_bus
    from app.services.auth import AuthService

    user = SimpleNamespace(id="viewer", email="viewer@example.invalid")
    monkeypatch.setattr(AuthService, "validate_access_token", AsyncMock(return_value=user))
    api = FastAPI()
    api.include_router(router)

    @api.post("/publish")
    async def publish():
        await event_bus.publish("TOPICS_UPDATED", {"count": 6})
        return len(event_bus.subscribers)

    with TestClient(api) as client:
        with client.websocket_connect("/ws") as unauthenticated:
            assert unauthenticated.receive_json()["type"] == "ERROR"
        with client.websocket_connect("/ws?token=fixture") as ws:
            assert client.post("/publish").json() == 1
            assert ws.receive_json() == {"type": "TOPICS_UPDATED", "data": {"count": 6}}
            ws.close()

            # Let the server handle the close frame before TestClient cancels its task.
            async def disconnected():
                import asyncio

                async with asyncio.timeout(2):
                    while event_bus.subscribers:
                        await asyncio.sleep(0.01)

            client.portal.call(disconnected)
        assert client.post("/publish").json() == 0


async def test_failure_after_claim_and_clock_recovery(db_session, monkeypatch):
    queue = Queue(db_session.store)
    scheduler = Scheduler(queue)
    task = AsyncMock(side_effect=[RuntimeError("test"), 5])
    scheduler.periodic = {"topics": Schedule(task, 30)}
    monkeypatch.setattr("app.worker.scheduler.time", lambda: 100)
    await queue.ensure(Job("topics", 100))
    await scheduler.tick()
    (failed,) = await queue.list_jobs()
    assert failed.attempts == 1 and failed.due == 105 and failed.owner == ""
    monkeypatch.setattr("app.worker.scheduler.time", lambda: 105)
    await scheduler.tick()
    (finished,) = await queue.list_jobs()
    assert finished.last_success == 105 and finished.attempts == 0 and finished.due == 135
