"""One bounded stream per authenticated WebSocket in the API process."""

import asyncio
import json
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any


class EventBus:
    def __init__(self) -> None:
        self.subscribers: set[asyncio.Queue[str]] = set()

    @asynccontextmanager
    async def subscribe(self) -> AsyncIterator[asyncio.Queue[str]]:
        queue: asyncio.Queue[str] = asyncio.Queue(maxsize=128)
        self.subscribers.add(queue)
        try:
            yield queue
        finally:
            self.subscribers.discard(queue)

    async def publish(self, event_type: str, data: dict[str, Any] | None = None) -> None:
        message = json.dumps({"type": event_type, "data": data or {}}, default=str)
        for queue in self.subscribers:
            # Refresh hints are expendable. Never block a request on a slow client.
            if queue.full():
                queue.get_nowait()
            queue.put_nowait(message)


event_bus = EventBus()
