"""One-way offline import from a v1 PostgreSQL container into a fresh CE namespace.

Run from backend/ with the v2 environment. The v2 application never imports
this tool. The sole source connection is psql inside the given source container.
"""

import argparse
import asyncio
import json
import re
import subprocess
from collections import Counter
from datetime import timedelta
from hashlib import sha256
from itertools import batched, groupby
from uuid import uuid4

from app.config import settings
from app.core.database import GraphSession
from app.models import (
    Aggregation,
    ApiToken,
    AuditEvent,
    BrokerStats,
    Environment,
    Notification,
    NotificationChannel,
    NotificationDelivery,
    OIDCProvider,
    Permission,
    Role,
    RolePermission,
    Session,
    SubscriptionStats,
    TopicStats,
    User,
    UserRole,
)
from app.models.okd_environment import OKDEnvironment
from app.repositories.audit import AuditRepository, event_triples
from app.repositories.stats import Measurements

TABLES = {
    "users": User,
    "environments": Environment,
    "permissions": Permission,
    "roles": Role,
    "user_roles": UserRole,
    "role_permissions": RolePermission,
    "oidc_providers": OIDCProvider,
    "api_tokens": ApiToken,
    "sessions": Session,
    "notifications": Notification,
    "notification_channels": NotificationChannel,
    "notification_deliveries": NotificationDelivery,
    "audit_events": AuditEvent,
    "topic_stats": TopicStats,
    "subscription_stats": SubscriptionStats,
    "broker_stats": BrokerStats,
    "aggregations": Aggregation,
}
KEYS = {
    TopicStats: "tenant,namespace,topic",
    SubscriptionStats: "tenant,namespace,topic,subscription",
    BrokerStats: "broker_url",
    Aggregation: "aggregation_type,aggregation_key",
}


FINAL_SCHEMA = "008_notification_channels"
BACKOFFICE_SCHEMA = "20260301_000000"


def table_models(*, backoffice=False):
    return TABLES | {"okd_environments": OKDEnvironment} if backoffice else TABLES


def export_sql(*, backoffice=False):
    # Fixed SQL only. Never pass a password or application data on the command line.
    sql = [
        "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY",
        "SELECT string_agg(version_num, '+' ORDER BY version_num) FROM public.alembic_version",
    ]
    models = table_models(backoffice=backoffice)
    for table, model in models.items():
        if model is OKDEnvironment:
            # The v1 SQLAlchemy enum stores the Python member name.
            sql.append("""SELECT json_build_array('okd_environments',false,to_jsonb(t) ||
                jsonb_build_object('env_type', replace(t.env_type::text,'_','-')))
                FROM public.okd_environments t ORDER BY t.id""")
        elif model in KEYS:
            ts = "computed_at" if model is Aggregation else "collected_at"
            sql.append(f"""SELECT json_build_array('{table}',latest,record) FROM (
                SELECT t AS record, environment_id,{ts},row_number() OVER (
                    PARTITION BY environment_id,{KEYS[model]} ORDER BY {ts} DESC,id DESC
                )=1 AS latest FROM public.{table} t
                ) samples ORDER BY environment_id,latest,{ts}""")
        else:
            sql.append(
                f"SELECT json_build_array('{table}',false,t) FROM public.{table} t ORDER BY id"
            )
    totals = ",".join(
        f"'{name}',(SELECT count(*) FROM public.{name})" for name in models
    )
    sql.extend([f"SELECT json_build_object({totals})", "COMMIT"])
    return ";".join(sql)


def read_snapshot(stream):
    revision = stream.readline().strip()
    if revision not in (FINAL_SCHEMA, f"{FINAL_SCHEMA}+{BACKOFFICE_SCHEMA}"):
        raise ValueError("Source must be upgraded to the final v1 schema")
    models = table_models(backoffice=revision != FINAL_SCHEMA)
    counts = dict.fromkeys(models, 0)
    for line in stream:
        item = json.loads(line)
        if isinstance(item, dict):
            if item != counts or stream.readline():
                raise ValueError("Inconsistent source counts")
            return
        table, current, record = item
        counts[table] += 1
        yield table, current, models[table].model_validate(record)
    raise ValueError("Missing end of snapshot")


def source_rows(container):
    command = [
        "docker",
        "exec",
        "-u",
        "postgres",
        container,
        "psql",
        "-XqAt",
        "-v",
        "ON_ERROR_STOP=1",
        "-U",
        "pulsar",
        "-d",
        "pulsar_console",
        "-c",
        export_sql(),
    ]
    with subprocess.Popen(
        command, stdout=subprocess.PIPE, text=True, encoding="utf-8"
    ) as proc:
        assert proc.stdout is not None
        try:
            yield from read_snapshot(proc.stdout)
            if proc.wait():
                raise RuntimeError("Source read failed")
        finally:
            if proc.poll() is None:
                proc.terminate()


async def check_empty(session):
    store = session.store
    if (
        session.revision
        or await store.select(f"""SELECT ?g WHERE {{ GRAPH ?g {{ ?s ?p ?o }}
        FILTER (STRSTARTS(STR(?g),"{store.prefix}") || STRSTARTS(STR(?g),"{store.source}")) }} LIMIT 1""")
    ):
        raise ValueError("Target namespace or tenant graph already in use")


async def migrate(source, *, import_id=None, expected_counts=None):
    counts = Counter()
    models = table_models(
        backoffice=expected_counts is not None and "okd_environments" in expected_counts
    )
    audit_digest = sha256()
    identifier = str(import_id or uuid4())
    async with GraphSession() as session:
        store = session.store
        marker = store.iri("import")
        await check_empty(session)
        if not await store.update(
            f"""INSERT {{ GRAPH {marker} {{ {marker} <urn:pc:status> "loading" }} }}
            WHERE {{ FILTER NOT EXISTS {{ GRAPH {marker} {{ {marker} <urn:pc:status> ?status }} }} }}"""
        ):
            raise RuntimeError("Could not reserve namespace")
        for (table, current, env), group in groupby(
            source, key=lambda x: (x[0], x[1], getattr(x[2], "environment_id", None))
        ):
            model = models[table]
            records = (row for _, _, row in group)
            if model in KEYS:
                batches = [list(records)] if current else batched(records, 500)
                for batch in batches:
                    time = (
                        batch[-1].computed_at
                        if model is Aggregation
                        else batch[-1].collected_at
                    )
                    # Keep historical chunks strictly earlier than the current snapshot.
                    if not current:
                        time -= timedelta(microseconds=1)
                    counts[table] += await Measurements(session, env).publish(
                        model, batch, collected_at=time, verify=True
                    )
            elif model is AuditEvent:
                for batch in batched(records, 100):
                    for event in batch:
                        audit_digest.update(event.model_dump_json().encode())
                    data = " ".join(event_triples(store, e) for e in batch)
                    written = await store.update(
                        f"INSERT DATA {{ GRAPH {store.iri('audit')} {{ {data} }} }}"
                    )
                    if written != len(batch) * 6:
                        raise RuntimeError("Audit write count mismatch")
                    counts[table] += len(batch)
            else:
                for row in records:
                    session.add(row)
                    counts[table] += 1
        if expected_counts is not None and counts != Counter(expected_counts):
            raise RuntimeError("Source changed during migration")
        await session.commit()
        expected = session.snapshot()
        await session.load()
        if (
            session.snapshot() != expected
            or await AuditRepository(session).count_events() != counts["audit_events"]
        ):
            raise RuntimeError("Read-back verification failed")
        actual = sha256()
        async for row in store.pages(
            f"SELECT ?s ?v WHERE {{ GRAPH {store.iri('audit')} {{ ?s <urn:pc:event> ?v }} }} ORDER BY ?s"
        ):
            actual.update(row["v"].encode())
        if actual.digest() != audit_digest.digest():
            raise RuntimeError("Audit read-back mismatch")
        changed = await store.update(f"""DELETE {{ GRAPH {marker} {{ {marker} <urn:pc:status> "loading" }} }}
            INSERT {{ GRAPH {marker} {{ {marker} <urn:pc:status> "verified" ; <urn:pc:importSource> <{store.source}> ; <urn:pc:importId> "{identifier}" }} }}
            WHERE {{ GRAPH {marker} {{ {marker} <urn:pc:status> "loading" }} }}""")
        if not changed:
            raise RuntimeError("Import verification marker was not published")
    return {name: counts[name] for name in models}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "container", help="PostgreSQL container with the v1 schema at head"
    )
    parser.add_argument(
        "--namespace", required=True, help="New CE namespace for offline verification"
    )
    args = parser.parse_args()
    if (
        not re.fullmatch(r"[a-zA-Z0-9_-]{1,64}", args.namespace)
        or args.namespace == settings.indentiadb_namespace
    ):
        parser.error(
            "Choose a fresh namespace, different from the configured application namespace"
        )
    settings.indentiadb_namespace = args.namespace
    try:
        print(
            json.dumps(
                asyncio.run(migrate(source_rows(args.container))), sort_keys=True
            )
        )
    except Exception as exc:  # noqa: BLE001 - prevent credential fields in diagnostics
        # Pydantic diagnostics may include credential fields.
        raise SystemExit(
            f"Import failed ({type(exc).__name__}). Leave this namespace offline and retry with a new one."
        ) from None
