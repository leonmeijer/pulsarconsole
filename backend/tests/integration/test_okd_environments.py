"""Exercise the Backoffice routes against disposable CE and simulated GitLab."""

from unittest.mock import AsyncMock

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient

from app.api.deps import get_current_superuser
from app.api.v1 import okd_environments
from app.config import settings
from app.core.database import GraphSession
from app.models import User
from app.repositories.user import UserRepository


@pytest.mark.usefixtures("isolated_ce")
@pytest.mark.parametrize(
    ("environment", "expected_admin"),
    [("development", True), ("staging", False), ("production", False)],
)
async def test_oidc_first_login_admin(monkeypatch, environment, expected_admin):
    monkeypatch.setattr(settings, "app_env", environment)
    async with GraphSession() as session:
        user, created, bootstrap_admin = await UserRepository(session).find_or_create_from_oidc(
            "first", "https://idp.example.invalid", "first@example.invalid"
        )
        assert created
        assert bootstrap_admin is expected_admin
        assert user.is_global_admin is expected_admin


@pytest.mark.asyncio
@pytest.mark.usefixtures("isolated_ce")
async def test_backoffice_preview_lifecycle(monkeypatch):
    app = FastAPI()
    app.include_router(okd_environments.router, prefix="/api/v1")
    url = "/api/v1/okd-environments"
    owner = User(email="owner@example.invalid", subject="owner", issuer="test")
    async with GraphSession() as session:
        session.add(owner)
        await session.commit()
    fake_gitlab = AsyncMock(
        side_effect=[
            {"id": 42, "web_url": "https://gitlab.example.invalid/pipelines/42"},
            {"status": "success"},
        ]
    )
    monkeypatch.setattr(okd_environments, "gitlab_pipeline", fake_gitlab)
    monkeypatch.setattr(settings, "gitlab_url", "https://gitlab.example.invalid")
    monkeypatch.setattr(settings, "gitlab_token", "test-token")
    monkeypatch.setattr(settings, "gitlab_gitops_project_id", "42")

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        assert (await client.get(url)).status_code == 503
        monkeypatch.setattr(settings, "oidc_enabled", True)
        assert (await client.get(url)).status_code == 401
        app.dependency_overrides[get_current_superuser] = lambda: owner

        data = {"name": "preview-1", "env_type": "dev-test"}
        response = await client.post(url, json=data)
        assert response.status_code == 202
        assert response.json()["created_by"]["id"] == str(owner.id)
        assert response.json()["status"] == "provisioning"
        assert (await client.post(url, json=data)).status_code == 400
        fake_gitlab.assert_awaited_once()

        assert (await client.get(url + "/preview-1/status")).json()["status"] == "ready"
        assert (await client.get(url)).json()["items"][0]["status"] == "ready"
        assert (await client.delete(url + "/preview-1")).status_code == 204
        assert (await client.get(url)).json() == {"items": [], "total": 0}
