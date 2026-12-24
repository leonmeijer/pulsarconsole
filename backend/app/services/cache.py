"""Single-process cache and independent message-browse limits."""

import json
from collections import OrderedDict
from datetime import UTC, datetime
from fnmatch import fnmatchcase
from time import monotonic
from typing import Any, NamedTuple

from app.config import settings
from app.core.logging import get_logger

logger = get_logger(__name__)


class CacheKeys:
    """Cache key patterns for different resources."""

    ENVIRONMENT_CONFIG = "env:{env_id}:config"
    TENANTS_LIST = "env:{env_id}:tenants:list"
    TENANT_NAMESPACES = "env:{env_id}:tenant:{tenant}:namespaces"
    NAMESPACE_TOPICS = "env:{env_id}:namespace:{tenant}/{namespace}:topics"
    TOPIC_STATS = "env:{env_id}:topic:{topic}:stats"
    TOPIC_SUBSCRIPTIONS = "env:{env_id}:topic:{topic}:subscriptions"
    BROKER_LIST = "env:{env_id}:broker:list"
    BROKER_STATS = "env:{env_id}:broker:{broker}:stats"
    RATE_LIMIT_BROWSE = "ratelimit:browse:{session_id}"

    @classmethod
    def tenant_namespaces(cls, env_id: str, tenant: str) -> str:
        """Get cache key for tenant's namespaces."""
        return cls.TENANT_NAMESPACES.format(env_id=env_id, tenant=tenant)

    @classmethod
    def namespace_topics(cls, env_id: str, tenant: str, namespace: str) -> str:
        """Get cache key for namespace's topics."""
        return cls.NAMESPACE_TOPICS.format(env_id=env_id, tenant=tenant, namespace=namespace)

    @classmethod
    def topic_stats(cls, env_id: str, topic: str) -> str:
        """Get cache key for topic stats."""
        return cls.TOPIC_STATS.format(env_id=env_id, topic=topic)

    @classmethod
    def topic_subscriptions(cls, env_id: str, topic: str) -> str:
        """Get cache key for topic subscriptions."""
        return cls.TOPIC_SUBSCRIPTIONS.format(env_id=env_id, topic=topic)

    @classmethod
    def broker_stats(cls, env_id: str, broker: str) -> str:
        """Get cache key for broker stats."""
        return cls.BROKER_STATS.format(env_id=env_id, broker=broker)

    @classmethod
    def tenants_list(cls, env_id: str) -> str:
        """Get cache key for tenants list."""
        return cls.TENANTS_LIST.format(env_id=env_id)

    @classmethod
    def broker_list(cls, env_id: str) -> str:
        """Get cache key for broker list."""
        return cls.BROKER_LIST.format(env_id=env_id)

    @classmethod
    def rate_limit_browse(cls, session_id: str) -> str:
        """Get cache key for browse rate limiting."""
        return cls.RATE_LIMIT_BROWSE.format(session_id=session_id)


class CacheTTL:
    """Cache TTL values in seconds."""

    ENVIRONMENT = 300  # 5 minutes
    LISTS = 10  # 10 seconds for tenant/namespace lists with stats
    STATS = 30  # 30 seconds
    BROKER = 5  # 5 seconds for real-time metrics
    RATE_LIMIT = 60  # 1 minute


class Entry(NamedTuple):
    value: str
    created: float
    ttl: int
    size: int


class CacheService:
    """Bound cache size even for large lists. Mutations never yield mid-operation."""

    def __init__(self, budget: int = 16 * 1024 * 1024) -> None:
        self.budget = budget
        self.entries: OrderedDict[str, Entry] = OrderedDict()
        self.size = 0
        self.limits: OrderedDict[str, tuple[float, int]] = OrderedDict()

    def _drop(self, key: str) -> None:
        entry = self.entries.pop(key, None)
        if entry:
            self.size -= entry.size

    def _read(self, key: str) -> Entry | None:
        entry = self.entries.get(key)
        if entry and monotonic() - entry.created >= entry.ttl:
            self._drop(key)
            return None
        if entry:
            self.entries.move_to_end(key)
        return entry

    async def get(self, key: str) -> str | None:
        entry = self._read(key)
        return entry.value if entry else None

    async def set(self, key: str, value: str, ttl: int | None = None) -> bool:
        self._drop(key)
        size = len(key.encode()) + len(value.encode())
        ttl = settings.cache_ttl_seconds if ttl is None else ttl
        if size > self.budget or ttl <= 0:
            return False
        while self.size + size > self.budget or len(self.entries) >= 4096:
            self._drop(next(iter(self.entries)))
        self.entries[key] = Entry(value, monotonic(), ttl, size)
        self.size += size
        return True

    async def delete(self, key: str) -> bool:
        self._drop(key)
        return True

    async def delete_pattern(self, pattern: str) -> int:
        keys = [k for k in self.entries if fnmatchcase(k, pattern)]
        for key in keys:
            self._drop(key)
        return len(keys)

    async def get_with_metadata(self, key: str) -> dict[str, Any] | None:
        entry = self._read(key)
        if not entry:
            return None
        try:
            data = json.loads(entry.value)
        except json.JSONDecodeError:
            return None
        age = monotonic() - entry.created
        return {
            "data": data,
            "cached_at": datetime.now(UTC).timestamp() - age,
            "age_seconds": int(age),
            "is_stale": age > entry.ttl * 0.8,
        }

    async def get_json(self, key: str) -> dict[str, Any] | list[Any] | None:
        """Get a JSON value from cache."""
        value = await self.get(key)
        if value:
            try:
                data = json.loads(value)
                if isinstance(data, (dict, list)):
                    return data
            except json.JSONDecodeError:
                logger.warning("Failed to parse cached JSON", key=key)
        return None

    async def set_json(
        self,
        key: str,
        value: dict[str, Any] | list[Any],
        ttl: int | None = None,
    ) -> bool:
        """Set a JSON value in cache."""
        try:
            json_str = json.dumps(value, default=str)
            return await self.set(key, json_str, ttl)
        except (TypeError, ValueError) as e:
            logger.warning("Failed to serialize to JSON", key=key, error=str(e))
            return False

    # -------------------------------------------------------------------------
    async def get_tenants(self, env_id: str) -> list[dict[str, Any]] | None:
        """Get cached tenants list."""
        value = await self.get_json(CacheKeys.tenants_list(env_id))
        return value if isinstance(value, list) else None

    async def set_tenants(self, env_id: str, tenants: list[dict[str, Any]]) -> bool:
        """Cache tenants list."""
        return await self.set_json(CacheKeys.tenants_list(env_id), tenants, CacheTTL.LISTS)

    async def invalidate_tenants(self, env_id: str) -> bool:
        """Invalidate tenants cache."""
        return await self.delete(CacheKeys.tenants_list(env_id))

    # -------------------------------------------------------------------------
    # Namespace cache operations
    # -------------------------------------------------------------------------

    async def get_namespaces(self, env_id: str, tenant: str) -> list[dict[str, Any]] | None:
        """Get cached namespaces for a tenant."""
        value = await self.get_json(CacheKeys.tenant_namespaces(env_id, tenant))
        return value if isinstance(value, list) else None

    async def set_namespaces(
        self, env_id: str, tenant: str, namespaces: list[dict[str, Any]]
    ) -> bool:
        """Cache namespaces for a tenant."""
        return await self.set_json(
            CacheKeys.tenant_namespaces(env_id, tenant),
            namespaces,
            CacheTTL.LISTS,
        )

    async def invalidate_namespaces(self, env_id: str, tenant: str) -> bool:
        """Invalidate namespaces cache for a tenant."""
        return await self.delete(CacheKeys.tenant_namespaces(env_id, tenant))

    # -------------------------------------------------------------------------
    # Topic cache operations
    # -------------------------------------------------------------------------

    async def get_topics(
        self, env_id: str, tenant: str, namespace: str
    ) -> list[dict[str, Any]] | None:
        """Get cached topics for a namespace."""
        value = await self.get_json(CacheKeys.namespace_topics(env_id, tenant, namespace))
        return value if isinstance(value, list) else None

    async def set_topics(
        self,
        env_id: str,
        tenant: str,
        namespace: str,
        topics: list[dict[str, Any]],
    ) -> bool:
        """Cache topics for a namespace."""
        return await self.set_json(
            CacheKeys.namespace_topics(env_id, tenant, namespace),
            topics,
            CacheTTL.LISTS,
        )

    async def invalidate_topics(self, env_id: str, tenant: str, namespace: str) -> bool:
        """Invalidate topics cache for a namespace."""
        return await self.delete(CacheKeys.namespace_topics(env_id, tenant, namespace))

    # -------------------------------------------------------------------------
    # Topic stats cache operations
    # -------------------------------------------------------------------------

    async def get_topic_stats(self, env_id: str, topic: str) -> dict[str, Any] | None:
        """Get cached topic stats."""
        value = await self.get_json(CacheKeys.topic_stats(env_id, topic))
        return value if isinstance(value, dict) else None

    async def set_topic_stats(self, env_id: str, topic: str, stats: dict[str, Any]) -> bool:
        """Cache topic stats."""
        return await self.set_json(
            CacheKeys.topic_stats(env_id, topic),
            stats,
            CacheTTL.STATS,
        )

    async def invalidate_topic_stats(self, env_id: str, topic: str) -> bool:
        """Invalidate topic stats cache."""
        return await self.delete(CacheKeys.topic_stats(env_id, topic))

    # -------------------------------------------------------------------------
    # Subscription cache operations
    # -------------------------------------------------------------------------

    async def get_subscriptions(self, env_id: str, topic: str) -> list[dict[str, Any]] | None:
        """Get cached subscriptions for a topic."""
        value = await self.get_json(CacheKeys.topic_subscriptions(env_id, topic))
        return value if isinstance(value, list) else None

    async def set_subscriptions(
        self, env_id: str, topic: str, subscriptions: list[dict[str, Any]]
    ) -> bool:
        """Cache subscriptions for a topic."""
        return await self.set_json(
            CacheKeys.topic_subscriptions(env_id, topic),
            subscriptions,
            CacheTTL.LISTS,
        )

    async def invalidate_subscriptions(self, env_id: str, topic: str) -> bool:
        """Invalidate subscriptions cache for a topic."""
        return await self.delete(CacheKeys.topic_subscriptions(env_id, topic))

    # -------------------------------------------------------------------------
    # Broker cache operations
    # -------------------------------------------------------------------------

    async def get_brokers(self, env_id: str) -> list[dict[str, Any]] | None:
        """Get cached brokers list."""
        value = await self.get_json(CacheKeys.broker_list(env_id))
        return value if isinstance(value, list) else None

    async def set_brokers(self, env_id: str, brokers: list[dict[str, Any]]) -> bool:
        """Cache brokers list."""
        return await self.set_json(CacheKeys.broker_list(env_id), brokers, CacheTTL.BROKER)

    async def invalidate_brokers(self, env_id: str) -> bool:
        """Invalidate brokers cache."""
        return await self.delete(CacheKeys.broker_list(env_id))

    async def get_broker_stats(self, env_id: str, broker: str) -> dict[str, Any] | None:
        """Get cached broker stats."""
        value = await self.get_json(CacheKeys.broker_stats(env_id, broker))
        return value if isinstance(value, dict) else None

    async def set_broker_stats(self, env_id: str, broker: str, stats: dict[str, Any]) -> bool:
        """Cache broker stats."""
        return await self.set_json(
            CacheKeys.broker_stats(env_id, broker),
            stats,
            CacheTTL.STATS,
        )

    # -------------------------------------------------------------------------
    # Rate limiting
    # -------------------------------------------------------------------------

    async def check_rate_limit(
        self, session_id: str, limit: int | None = None, window_seconds: int = 60
    ) -> tuple[bool, int]:
        limit = limit or settings.browse_rate_limit_per_minute
        now = monotonic()
        expiry, count = self.limits.get(session_id, (0.0, 0))
        if now >= expiry:
            if len(self.limits) >= 16384:
                self.limits = OrderedDict((k, v) for k, v in self.limits.items() if v[0] > now)
                if len(self.limits) >= 16384:
                    return False, limit
            count = 0
        self.limits[session_id] = (now + window_seconds, count + 1)
        return count < limit, count + 1

    async def get_rate_limit_remaining(self, session_id: str, limit: int | None = None) -> int:
        limit = limit or settings.browse_rate_limit_per_minute
        expiry, count = self.limits.get(session_id, (0.0, 0))
        return max(0, limit - count) if expiry > monotonic() else limit

    async def invalidate_tenant(self, env_id: str, tenant: str) -> None:
        """Invalidate all cache entries for a tenant."""
        await self.invalidate_tenants(env_id)
        await self.invalidate_namespaces(env_id, tenant)
        await self.delete_pattern(f"env:{env_id}:namespace:{tenant}/*")

    async def invalidate_namespace(self, env_id: str, tenant: str, namespace: str) -> None:
        """Invalidate all cache entries for a namespace."""
        await self.invalidate_namespaces(env_id, tenant)
        await self.invalidate_topics(env_id, tenant, namespace)

    async def invalidate_topic(self, env_id: str, topic: str) -> None:
        """Invalidate all cache entries for a topic."""
        await self.invalidate_topic_stats(env_id, topic)
        await self.invalidate_subscriptions(env_id, topic)

    async def invalidate_all(self) -> int:
        """Invalidate all cache entries."""
        return await self.delete_pattern("*")


# Singleton instance
cache_service = CacheService()
