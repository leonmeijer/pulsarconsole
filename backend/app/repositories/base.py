"""Common operations on typed graph resources."""

from typing import Any, Generic, TypeVar
from uuid import UUID

from app.core.database import GraphSession
from app.models.base import BaseModel

ModelT = TypeVar("ModelT", bound=BaseModel)


class BaseRepository(Generic[ModelT]):
    def __init__(self, model: type[ModelT], session: GraphSession):
        self.model = model
        self.session = session

    def find(self, **criteria) -> list[ModelT]:
        return self.session.find(self.model, **criteria)

    def first(self, **criteria) -> ModelT | None:
        return self.session.first(self.model, **criteria)

    async def get_by_id(self, id: UUID) -> ModelT | None:
        return self.session.get(self.model, id)

    async def get_all(self, skip: int = 0, limit: int = 100) -> list[ModelT]:
        return sorted(self.find(), key=lambda x: x.created_at)[skip : skip + limit]

    async def count(self) -> int:
        return len(self.find())

    async def create(self, **kwargs: Any) -> ModelT:
        row = self.model(**kwargs)
        self.session.add(row)
        return row

    async def update(self, id: UUID, **kwargs: Any) -> ModelT | None:
        row = await self.get_by_id(id)
        if row:
            for field, value in kwargs.items():
                if field in self.model.model_fields and field != "id":
                    setattr(row, field, value)
        return row

    async def delete(self, id: UUID) -> bool:
        row = await self.get_by_id(id)
        if row:
            await self.session.delete(row)
        return row is not None

    async def exists(self, id: UUID) -> bool:
        return await self.get_by_id(id) is not None
