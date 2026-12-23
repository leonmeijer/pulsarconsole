"""Typed resources shared by the console's RDF graphs."""

from datetime import UTC, datetime
from uuid import UUID, uuid4

from pydantic import BaseModel as Schema
from pydantic import ConfigDict, Field


def now() -> datetime:
    return datetime.now(UTC)


class BaseModel(Schema):
    model_config = ConfigDict(validate_assignment=True, extra="forbid", hide_input_in_errors=True)
    id: UUID = Field(default_factory=uuid4)
    created_at: datetime = Field(default_factory=now)
    updated_at: datetime = Field(default_factory=now)
