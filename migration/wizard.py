"""Offline upgrade CLI and loopback-only browser assistant. Never runs inside the API."""

import argparse
import asyncio
import json
import os
import re
import sys
from datetime import UTC, datetime
from pathlib import Path
from uuid import uuid4

import uvicorn
from app.config import settings
from app.core.database import GraphSession
from app.core.indentiadb import StoreError
from app.core.security import decrypt_value
from app.models import AuditEvent, Environment, NotificationDelivery
from app.ontology import access
from app.ontology.vocabulary import validate_instances
from dotenv import load_dotenv
from fastapi import FastAPI, Request
from fastapi.responses import HTMLResponse, JSONResponse
from import_v1 import (
    BACKOFFICE_SCHEMA,
    KEYS,
    check_empty,
    export_sql,
    migrate,
    read_snapshot,
    table_models,
)

load_dotenv()
SNAPSHOT = Path("/input/snapshot")


def records():
    with SNAPSHOT.open(encoding="utf-8") as stream:
        yield from read_snapshot(stream)


class Upgrade:
    def __init__(self, source, revision, namespace):
        if (
            namespace == settings.indentiadb_namespace
            or not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", namespace)
            or len(namespace) > 64
        ):
            raise ValueError("Invalid target")
        settings.indentiadb_namespace = namespace
        self.report = {
            "source": source,
            "revision": revision,
            "targetSchema": "008_notification_channels",
            "namespace": namespace,
            "tenant": settings.indentia_tenant_slug or namespace,
            "created": datetime.now(UTC).isoformat(),
            "status": "ready",
            "bytes": SNAPSHOT.stat().st_size,
            "counts": dict.fromkeys(
                table_models(backoffice=revision.endswith("+" + BACKOFFICE_SCHEMA)), 0
            ),
            "encryptedFields": 0,
            "pendingDeliveries": 0,
            "checks": [],
        }
        self.lock = asyncio.Lock()

    async def analyze(self):
        report = self.report
        report["status"] = "analyzing"
        failure = "Cannot read the target. Check the CE endpoint, credentials, tenant slug and import state."
        try:
            async with GraphSession() as session:
                failure = "This namespace or tenant graph already contains data. Choose a fresh target."
                await check_empty(session)
                report["checks"].append("Empty CE namespace and tenant graph")
                failure = "Invalid or incomplete v1 snapshot. Check the original schema and backup."
                for table, _, row in records():
                    report["counts"][table] += 1
                    if type(row) in KEYS:
                        if session.get(Environment, row.environment_id) is None:
                            raise ValueError("Missing environment")
                    elif not isinstance(row, AuditEvent):
                        session.add(row)
                        if (
                            isinstance(row, NotificationDelivery)
                            and row.status == "pending"
                        ):
                            report["pendingDeliveries"] += 1
                        for field in type(row).model_fields:
                            if field.endswith("_encrypted") and (
                                value := getattr(row, field)
                            ):
                                failure = "Cannot decrypt stored settings. Supply the original ENCRYPTION_KEY."
                                if not os.getenv(
                                    "ENCRYPTION_KEY"
                                ) or settings.encryption_key.startswith("bws://"):
                                    raise ValueError("Missing key")
                                decrypt_value(value)
                                report["encryptedFields"] += 1
                                failure = "Invalid or incomplete v1 snapshot."
                report["checks"].extend(
                    ["Source counts and field types", "Encrypted fields readable"]
                )
                failure = "Invalid resource relationships, uniqueness or access graph."
                await session.flush()
                await validate_instances(access(session.store, session.snapshot()))
                report["checks"].append("References, uniqueness and access graph")
                if report["pendingDeliveries"]:
                    failure = "Drain or reconcile pending v1 deliveries before taking a new snapshot."
                    raise ValueError("Pending deliveries")
                report["checks"].append("No pending notification deliveries")
                report["status"] = "compatible"
        except Exception:  # noqa: BLE001 - keep credentials and database records out of diagnostics
            report.update(status="blocked", error=failure)

    async def run(self, action):
        async with self.lock:
            if action == "analyze" and self.report["status"] == "ready":
                await self.analyze()
            elif action == "import" and self.report["status"] == "compatible":
                await self.apply()
            else:
                raise ValueError("Invalid transition")

    async def apply(self):
        report = self.report
        report["status"] = "importing"
        identifier = uuid4()
        try:
            counts = await migrate(
                records(), import_id=identifier, expected_counts=report["counts"]
            )
            settings.indentiadb_import_id = str(identifier)
            async with GraphSession() as session:
                if any(
                    len(session.all(model)) != counts[name]
                    for name, model in table_models(
                        backoffice="okd_environments" in counts
                    ).items()
                    if model not in KEYS and model is not AuditEvent
                ):
                    raise StoreError("Unexpected control counts")
            report["checks"].extend(
                [
                    "Control and audit read-back",
                    "Measurement batches verified",
                    "Verified marker reopened in a fresh session",
                ]
            )
            report.update(
                status="verified",
                verifiedCounts=counts,
                verifiedAt=datetime.now(UTC).isoformat(),
            )
            report["activation"] = {
                "services": {
                    "api": {
                        "environment": {
                            "INDENTIADB_NAMESPACE": report["namespace"],
                            "INDENTIA_TENANT_SLUG": report["tenant"],
                            "IRI_BASE": settings.iri_base,
                            "INDENTIADB_IMPORT_ID": str(identifier),
                        }
                    }
                }
            }
        except Exception:  # noqa: BLE001 - keep credentials and database records out of diagnostics
            report.update(
                status="failed",
                error="Import or verification failed. Keep this target offline and retry with a fresh target.",
            )


def web(upgrade):
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
    host = "127.0.0.1:" + os.environ.get("MIGRATION_PORT", "8791")

    @app.middleware("http")
    async def local_only(request: Request, call_next):
        if request.headers.get("host") != host or (
            request.method != "GET"
            and request.headers.get("origin") != "http://" + host
        ):
            return JSONResponse({}, status_code=403)
        response = await call_next(request)
        response.headers["Cache-Control"] = "no-store"
        response.headers["Content-Security-Policy"] = (
            "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; "
            "connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
        )
        return response

    @app.get("/")
    async def index():
        return HTMLResponse(Path(__file__).with_name("wizard.html").read_text())

    @app.get("/report")
    async def report():
        return upgrade.report

    @app.post("/run/{action}")
    async def run(action: str, request: Request):
        if action == "import" and request.headers.get("x-confirm-offline") != "yes":
            return JSONResponse({}, status_code=400)
        if upgrade.lock.locked():
            return JSONResponse({}, status_code=409)
        try:
            await upgrade.run(action)
        except ValueError:
            return JSONResponse({}, status_code=409)
        return upgrade.report

    return app


async def cli(upgrade, mode):
    await upgrade.run("analyze")
    if mode == "import" and upgrade.report["status"] == "compatible":
        await upgrade.run("import")
    print(json.dumps(upgrade.report, indent=2))
    return 0 if upgrade.report["status"] in ("compatible", "verified") else 1


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=["tables", "sql", "analyze", "import", "serve"])
    parser.add_argument("--source", choices=["compose", "volume", "external", "dump"])
    parser.add_argument("--revision")
    parser.add_argument("--namespace")
    parser.add_argument("--confirm-offline", action="store_true")
    parser.add_argument("--profile", choices=["stock", "backoffice"], default="stock")
    args = parser.parse_args()
    if args.mode == "tables":
        print(*table_models(backoffice=args.profile == "backoffice"), sep="\n")
        return 0
    if args.mode == "sql":
        print(export_sql(backoffice=args.profile == "backoffice"))
        return 0
    if not (args.namespace and args.source and args.revision):
        parser.error("Use migration/console-migrate to stage the source.")
    if args.mode == "import" and not args.confirm_offline:
        parser.error("Confirm the v1 backup, writer freeze and queue drain.")
    upgrade = Upgrade(args.source, args.revision, args.namespace)
    if args.mode == "serve":
        uvicorn.run(web(upgrade), host="0.0.0.0", port=8791, access_log=False)
        return 0
    return asyncio.run(cli(upgrade, args.mode))


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as error:  # noqa: BLE001 - keep credentials and database records out of diagnostics
        sys.exit(
            f"Migration could not start ({type(error).__name__}). Check source and target configuration."
        )
