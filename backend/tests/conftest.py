"""Integration suite. Use a disposable CE instance, isolated per test."""

import os
from uuid import uuid4

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient

from app.config import settings
from app.core.database import GraphSession
from app.main import app


@pytest.fixture
def isolated_ce(monkeypatch):
    url = os.getenv("TEST_INDENTIADB_URL")
    if not url:
        pytest.skip("Set TEST_INDENTIADB_URL to the disposable Community Edition endpoint")
    monkeypatch.setattr(settings, "indentiadb_url", url)
    monkeypatch.setattr(settings, "indentiadb_namespace", "test-" + uuid4().hex)
    monkeypatch.setattr(settings, "oidc_enabled", False)


@pytest_asyncio.fixture
async def db_session(isolated_ce):
    async with GraphSession() as session:
        yield session


@pytest_asyncio.fixture
async def async_client(isolated_ce):
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        yield client
