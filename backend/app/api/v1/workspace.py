"""Public metadata only. Every screen uses the existing Pulsar session and permissions."""

import json
from pathlib import Path

from fastapi import APIRouter

from app.config import settings

router = APIRouter(prefix="/integrations/fabrica", tags=["Workspace"])
registry = json.loads((Path(__file__).parents[2] / "workspace.json").read_text(encoding="utf-8"))


@router.get("/manifest")
async def manifest() -> dict:
    return {
        "id": registry["id"],
        "name": registry["name"],
        "prefix": registry["prefix"],
        "protocol": registry["protocol"],
        "oidcAudience": settings.oidc_client_id if settings.oidc_enabled else None,
        "screens": [
            {k: v for k, v in screen.items() if k != "page"} for screen in registry["screens"]
        ],
    }
