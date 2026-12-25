"""Backoffice preview environment lifecycle, enabled with GitLab configuration."""

from urllib.parse import quote

import httpx
from fastapi import APIRouter, Depends, HTTPException

from app.api.deps import CurrentSuperuser, DbSession
from app.config import settings
from app.models.okd_environment import OKDEnvironment, OKDEnvironmentStatus
from app.models.user import User
from app.schemas.okd_environment import (
    OKDEnvironmentCreate,
    OKDEnvironmentCreatedBy,
    OKDEnvironmentListResponse,
    OKDEnvironmentResponse,
    OKDEnvironmentStatusResponse,
)


def require_authentication() -> None:
    if not settings.oidc_enabled:
        raise HTTPException(
            status_code=503, detail="Authenticated preview management is not configured"
        )


router = APIRouter(
    prefix="/okd-environments",
    tags=["okd-environments"],
    dependencies=[Depends(require_authentication)],
)


async def gitlab_pipeline(method: str, suffix: str, body: dict | None = None) -> dict:
    token = settings.gitlab_token
    project = settings.gitlab_gitops_project_id
    if not (
        settings.gitlab_url and settings.gitlab_url.startswith("https://") and token and project
    ):
        raise HTTPException(status_code=503, detail="GitLab provisioning is not configured")
    path = f"/api/v4/projects/{quote(project, safe='')}/{suffix}"
    async with httpx.AsyncClient(
        base_url=settings.gitlab_url,
        headers={"PRIVATE-TOKEN": token},
        timeout=15,
    ) as client:
        response = await client.request(method, path, json=body)
        response.raise_for_status()
        return response.json()


def lookup(db: DbSession, name: str) -> OKDEnvironment:
    row = db.first(OKDEnvironment, name=name)
    if row is None:
        raise HTTPException(status_code=404, detail="Preview environment not found")
    return row


def render(db: DbSession, row: OKDEnvironment) -> OKDEnvironmentResponse:
    owner = db.get(User, row.created_by_id) if row.created_by_id else None
    data = row.model_dump(exclude={"created_by_id"})
    return OKDEnvironmentResponse(
        **data, created_by=OKDEnvironmentCreatedBy.model_validate(owner) if owner else None
    )


@router.get("", response_model=OKDEnvironmentListResponse)
async def list_environments(_user: CurrentSuperuser, db: DbSession) -> OKDEnvironmentListResponse:
    rows = sorted(db.all(OKDEnvironment), key=lambda record: record.created_at, reverse=True)
    return OKDEnvironmentListResponse(items=[render(db, row) for row in rows], total=len(rows))


@router.post("", response_model=OKDEnvironmentResponse, status_code=202)
async def create_environment(
    data: OKDEnvironmentCreate, user: CurrentSuperuser, db: DbSession
) -> OKDEnvironmentResponse:
    if not (
        settings.gitlab_url
        and settings.gitlab_url.startswith("https://")
        and settings.gitlab_token
        and settings.gitlab_gitops_project_id
    ):
        raise HTTPException(status_code=503, detail="GitLab provisioning is not configured")
    if db.first(OKDEnvironment, name=data.name):
        raise HTTPException(status_code=400, detail="Preview environment already exists")
    row = OKDEnvironment(
        **data.model_dump(), status=OKDEnvironmentStatus.pending, created_by_id=user.id
    )
    db.add(row)
    # Reserve the name before triggering the external side effect.
    await db.commit()
    try:
        pipeline = await gitlab_pipeline(
            "POST",
            "pipeline",
            {
                "ref": "main",
                "variables": [
                    {"key": "ENV_NAME", "value": data.name},
                    {"key": "ENV_TYPE", "value": data.env_type.value},
                    {"key": "TRIGGERED_BY", "value": "backoffice"},
                ],
            },
        )
        row.pipeline_id = int(pipeline["id"])
        row.pipeline_url = str(pipeline["web_url"])
        row.status = OKDEnvironmentStatus.provisioning
    except (httpx.HTTPError, HTTPException, KeyError, TypeError, ValueError):
        row.status = OKDEnvironmentStatus.failed
        row.error_message = "Pipeline status could not be confirmed. Check GitLab before retrying."
    return render(db, row)


@router.get("/{name}/status", response_model=OKDEnvironmentStatusResponse)
async def environment_status(
    name: str, _user: CurrentSuperuser, db: DbSession
) -> OKDEnvironmentStatusResponse:
    row = lookup(db, name)
    status = None
    if row.pipeline_id:
        try:
            pipeline = await gitlab_pipeline("GET", f"pipelines/{row.pipeline_id}")
            status = pipeline.get("status")
            if status == "success":
                row.status = OKDEnvironmentStatus.ready
                row.error_message = None
            elif status in ("failed", "canceled"):
                row.status = OKDEnvironmentStatus.failed
                row.error_message = f"Pipeline {status}"
            elif status in ("running", "pending", "created", "waiting_for_resource"):
                row.status = OKDEnvironmentStatus.provisioning
                row.error_message = None
        except (httpx.HTTPError, HTTPException, ValueError):
            pass
    return OKDEnvironmentStatusResponse(
        name=row.name,
        status=row.status,
        pipeline_id=row.pipeline_id,
        pipeline_url=row.pipeline_url,
        pipeline_status=status,
        error_message=row.error_message,
    )


@router.delete("/{name}", status_code=204)
async def delete_environment(name: str, _user: CurrentSuperuser, db: DbSession) -> None:
    await db.delete(lookup(db, name))
