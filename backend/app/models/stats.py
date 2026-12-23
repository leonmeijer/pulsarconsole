"""Statistics models for topics, subscriptions, brokers, and aggregations."""

import uuid
from datetime import datetime

from pydantic import Field

from app.models.base import BaseModel, now


class TopicStats(BaseModel):
    """Topic statistics snapshot."""

    environment_id: uuid.UUID
    tenant: str
    namespace: str
    topic: str
    partition_count: int = 1
    msg_rate_in: float = 0.0
    msg_rate_out: float = 0.0
    msg_throughput_in: float = 0.0
    msg_throughput_out: float = 0.0
    storage_size: int = 0
    backlog_size: int = 0
    collected_at: datetime = Field(default_factory=now)

    def __repr__(self) -> str:
        return f"<TopicStats(topic='{self.topic}', collected_at='{self.collected_at}')>"


class SubscriptionStats(BaseModel):
    """Subscription statistics snapshot."""

    environment_id: uuid.UUID
    tenant: str
    namespace: str
    topic: str
    subscription: str
    msg_rate_out: float = 0.0
    msg_throughput_out: float = 0.0
    msg_backlog: int = 0
    consumer_count: int = 0
    collected_at: datetime = Field(default_factory=now)

    def __repr__(self) -> str:
        return f"<SubscriptionStats(subscription='{self.subscription}', collected_at='{self.collected_at}')>"


class BrokerStats(BaseModel):
    """Broker statistics snapshot."""

    environment_id: uuid.UUID
    broker_url: str
    cpu_usage: float = 0.0
    memory_usage: float = 0.0
    direct_memory_usage: float = 0.0
    msg_rate_in: float = 0.0
    msg_rate_out: float = 0.0
    connection_count: int = 0
    collected_at: datetime = Field(default_factory=now)

    def __repr__(self) -> str:
        return f"<BrokerStats(broker_url='{self.broker_url}', collected_at='{self.collected_at}')>"


class Aggregation(BaseModel):
    """Precomputed aggregations for tenants and namespaces."""

    environment_id: uuid.UUID
    aggregation_type: str
    aggregation_key: str
    topic_count: int = 0
    total_backlog: int = 0
    total_msg_rate_in: float = 0.0
    total_msg_rate_out: float = 0.0
    total_storage_size: int = 0
    computed_at: datetime = Field(default_factory=now)

    def __repr__(self) -> str:
        return f"<Aggregation(type='{self.aggregation_type}', key='{self.aggregation_key}')>"
