"""WebSocket API for real-time updates."""

import asyncio

from fastapi import APIRouter, Query, WebSocket, WebSocketDisconnect, status

from app.core.database import GraphSession
from app.core.events import event_bus
from app.core.logging import get_logger
from app.services.auth import AuthService

router = APIRouter(prefix="/ws", tags=["websocket"])
logger = get_logger(__name__)


@router.websocket("")
async def websocket_endpoint(
    websocket: WebSocket,
    token: str | None = Query(None),
):
    """
    WebSocket endpoint for receiving real-time system events.
    """
    user = None
    try:
        if not token:
            logger.warning("WebSocket connection attempt without token")
            await websocket.accept()
            await websocket.send_json({"type": "ERROR", "message": "Authentication required"})
            await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
            return

        # Authenticate user
        try:
            async with GraphSession() as db:
                user = await AuthService(db).validate_access_token(token)
        except Exception as auth_err:
            logger.error("WebSocket auth error", error=str(auth_err))
            await websocket.accept()
            await websocket.send_json({"type": "ERROR", "message": "Authentication failed"})
            await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
            return

        if not user:
            logger.warning("WebSocket connection attempt with invalid token")
            await websocket.accept()
            await websocket.send_json({"type": "ERROR", "message": "Invalid token"})
            await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
            return

        logger.info("WebSocket connected", user_id=str(user.id), email=user.email)

        async with event_bus.subscribe() as messages:
            await websocket.accept()

            async def forward() -> None:
                while True:
                    await websocket.send_text(await messages.get())

            async def receive() -> None:
                while True:
                    await websocket.receive_text()

            tasks = [asyncio.create_task(forward()), asyncio.create_task(receive())]
            try:
                done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
                for task in done:
                    task.result()
            finally:
                for task in tasks:
                    task.cancel()
                await asyncio.gather(*tasks, return_exceptions=True)
    except WebSocketDisconnect:
        logger.info("WebSocket disconnected")
    except Exception as e:
        user_id = str(user.id) if user else "anonymous"
        logger.error("WebSocket unexpected error", error=str(e), user_id=user_id)
        try:
            if websocket.client_state.name != "DISCONNECTED":
                await websocket.close(code=status.WS_1011_INTERNAL_ERROR)
        except Exception:
            pass
