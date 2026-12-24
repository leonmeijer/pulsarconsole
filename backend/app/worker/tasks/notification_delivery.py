"""Send pending deliveries and record the outcome before acknowledging a job."""

from datetime import UTC, datetime
from uuid import UUID

from app.core.database import GraphSession
from app.core.indentiadb import Conflict
from app.models.notification import Notification
from app.models.notification_channel import NotificationChannel
from app.models.notification_delivery import DeliveryStatus, NotificationDelivery
from app.services.notification_channel import NotificationChannelService
from app.services.notification_dispatcher import DispatchResult, NotificationDispatcher

MAX_ATTEMPTS = 4


async def deliver(identifier: UUID) -> int | None:
    """Return a retry delay or None when complete. Never send a settled entry."""
    async with GraphSession() as session:
        record = session.get(NotificationDelivery, identifier)
        if not record or record.status != DeliveryStatus.PENDING:
            return None
        notification = session.get(Notification, record.notification_id)
        channel = session.get(NotificationChannel, record.channel_id)
        enabled = bool(channel and channel.is_enabled)
        if notification and channel and enabled:
            try:
                config = NotificationChannelService(session).get_decrypted_config(channel)
                result = await NotificationDispatcher().dispatch(channel, config, notification)
            except Exception as exc:
                result = DispatchResult(False, type(exc).__name__)
        else:
            result = DispatchResult(False, "Channel unavailable")

    # Retry a racing graph revision without repeating the external side effect.
    for _ in range(4):
        async with GraphSession() as session:
            record = session.get(NotificationDelivery, identifier)
            if not record or record.status != DeliveryStatus.PENDING:
                return None
            record.attempts += 1
            record.last_attempt_at = datetime.now(UTC)
            record.error_message = None if result.success else result.error or "Delivery failed"
            delay = None
            if result.success:
                record.status = DeliveryStatus.SENT.value
            elif not enabled or record.attempts >= MAX_ATTEMPTS:
                record.status = DeliveryStatus.FAILED.value
            else:
                delay = 30 * 2 ** (record.attempts - 1)
            try:
                await session.commit()
                return delay
            except Conflict:
                continue
    raise Conflict("Could not save notification delivery outcome")
