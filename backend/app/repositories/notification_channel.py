"""Repository for notification channel data access."""

from app.core.database import GraphSession
from app.models.notification_channel import ChannelType, NotificationChannel
from app.repositories.base import BaseRepository


class NotificationChannelRepository(BaseRepository[NotificationChannel]):
    """Repository for notification channel operations."""

    def __init__(self, session: GraphSession) -> None:
        super().__init__(NotificationChannel, session)

    async def get_by_name(self, name: str) -> NotificationChannel | None:
        return self.first(name=name)

    async def get_by_type(self, channel_type: ChannelType) -> list[NotificationChannel]:
        return self.find(channel_type=channel_type.value)

    async def get_enabled_channels(self) -> list[NotificationChannel]:
        return self.find(is_enabled=True)

    async def get_matching_channels(
        self,
        severity: str,
        notification_type: str,
    ) -> list[NotificationChannel]:
        """Get enabled channels that match the given severity and type filters."""
        # First get all enabled channels
        channels = await self.get_enabled_channels()

        # Filter in Python for JSONB contains logic
        matching = []
        for channel in channels:
            # Check severity filter (null means all)
            if channel.severity_filter is not None and severity not in channel.severity_filter:
                continue

            # Check type filter (null means all)
            if channel.type_filter is not None and notification_type not in channel.type_filter:
                continue

            matching.append(channel)

        return matching
