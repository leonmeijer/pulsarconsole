# Upgrade Pulsar Console 1.x to 2.2

The offline importer copies Console data from PostgreSQL into a **fresh IndentiaDB Community Edition namespace**. It leaves Pulsar messages on the broker. You choose when to start v2.2. Keep the v1 database and backups available for rollback.

Already running on IndentiaDB? Follow the [v2 storage and scheduler upgrade](indentiadb.md#execution-and-recovery). Fresh installations can use the [quick start](../README.md).

| Where is the v1 database? | Source option | What happens |
| --- | --- | --- |
| Bundled with Compose | `--compose pulsarconsole` | Copies the stopped PostgreSQL volume read-only and starts the copy. |
| Renamed or previously staged Docker volume | `--volume myproject_postgres_data_pg19` | Uses the specified stopped volume. |
| Central, shared or managed PostgreSQL | `--external` | Reads only the Console tables using a dedicated database account. PostgreSQL stays online. |
| Trusted backup from your DBA | `--dump /secure/console.dump` | Reads a PostgreSQL custom-format archive without a live source connection. |

## 1. Prepare the upgrade

1. Rehearse on an isolated copy. Keep the previous checkout, Compose project name, images, database backup, Redis backup and BWS entries. Test that you can restore them. **Never run `docker compose down -v` during an upgrade.**
2. Keep the original `ENCRYPTION_KEY` for saved credentials, along with `SECRET_KEY`, `JWT_SECRET_KEY` and your OIDC settings. Inject secrets through Bitwarden Secrets Manager. Only `bws://<SECRET_ID>` references belong in local `.env` files. The browser never asks for passwords.
3. Use a trusted host with Bash, a local Docker daemon, Compose and the BWS CLI. Reserve protected space for the source copy, dump, PostgreSQL staging database, sort files and JSON snapshot. Use encrypted storage for Docker and `TMPDIR`. Keep reports outside version control. The importer holds the control graph and latest measurement series in memory.
4. For the final run, close user traffic, stop v1 scheduling and producers, drain delayed, queued and in-flight work, then stop Console writers, including workers. Reconcile pending notifications before capturing the snapshot. Redis queue contents do not transfer. Keep writers stopped until the switch. For a bundled database, stop it cleanly using the original Compose file. Leave a shared PostgreSQL server running.

Run the remaining commands from the **v2.2 checkout**. Build the migration image once, or set `MIGRATOR_IMAGE` to a matching published `ghcr.io/leonmeijer/pulsarconsole-migrate` release if available. Image overrides include `PG16_IMAGE`, `PG19_IMAGE` and `PYTHON_IMAGE`.

```bash
bws run -- migration/build.sh
```

For a local CE target, start only storage under a **separate** Compose project. Keep the same project name for activation.

```bash
export COMPOSE_PROJECT_NAME=console22
bws run -- docker compose -f docker-compose.yml up -d --wait indentiadb
export CE_NETWORK="${COMPOSE_PROJECT_NAME}_storage"
export INDENTIADB_URL=http://indentiadb:7001
```

For production, skip the local storage commands. Supply the protected HTTPS `INDENTIADB_URL` and `INDENTIADB_TOKEN` through BWS. The endpoint must be reachable from both the migration container and the API. Set `CE_NETWORK` if a specific Docker network is required. Keep the target offline to other writers. [Review CE isolation and backup requirements](indentiadb.md#operating-the-service).

Choose a new lowercase namespace of up to 64 characters using letters, digits and internal hyphens. The tenant slug defaults to the new namespace. If you supply `INDENTIA_TENANT_SLUG` and `IRI_BASE`, the corresponding Pulsar Console graph must also be empty. Use a separate CE instance for rehearsals with a fixed registered slug.

## 2. Choose one source

### Bundled PostgreSQL

Use the **v1** project name. The launcher recognizes `<project>_postgres_data` (stock PostgreSQL 16) and `<project>_postgres_data_pg19` (staged PostgreSQL 19). If both exist, select the authoritative volume explicitly with `--volume`. The volume path requires the stock `pulsar` role, `pulsar_console` database and no external tablespaces. Use the external or archive route for other setups.

```bash
bws run -- migration/console-migrate serve --compose pulsarconsole --namespace console-import-01
```

### Central PostgreSQL

Ask the DBA for a login with `CONNECT` on the Console database, `USAGE` on `public` and full-row `SELECT` on `public.alembic_version` and the [Console tables](../migration/import_v1.py) present in that revision. No schema changes or database ownership are required. The PostgreSQL 19 client runs a read-only, table-filtered dump. Set `PGPASSWORD` in BWS. Use a hostname reachable from Docker, optionally setting `PG_SOURCE_NETWORK`. The default TLS mode is `verify-full`. Supply an absolute CA bundle path.

```bash
export PGHOST=postgres.example.org PGPORT=5432
export PGDATABASE=console_prod PGUSER=console_reader
export PGSSLMODE=verify-full PGSSLROOTCERT=/secure/postgres-ca.pem
bws run -- migration/console-migrate serve --external --namespace console-import-01
```

### DBA-provided archive

Use a trusted `pg_dump -Fc` archive captured **after** draining writers, with data for all Console tables and `public.alembic_version`. Request a filtered archive if other applications share the database. Plain SQL, physical backups and custom schema names are unsupported.

```bash
bws run -- migration/console-migrate serve --dump /secure/console.dump --namespace console-import-01
```

## 3. Analyze, import and verify

Open [the local wizard](http://127.0.0.1:8791) on the Docker host. You can set `MIGRATION_PORT` before launch. The launcher stages the snapshot **before** opening the wizard. Restart it with a new snapshot if writers were active. The web container receives a read-only snapshot and CE settings. It has no Docker socket or PostgreSQL credentials.

- Click **Analyze snapshot**. The launcher restores table data into a disposable PostgreSQL instance without external networking. It reconstructs the recorded v1 schema from the bundled Alembic chain (`001` through `008_notification_channels`) and upgrades only that copy. The analysis checks the target, snapshot totals, field types, encrypted values, references, access graph and pending deliveries without writing to CE.
- Compare counts with your backup. Confirm the backup and writer freeze, then choose **Import and verify**. Verification reads back control data, audit events and measurement batches, then opens a new session using the import ID.
- When the result is **Verified**, download `migration-report.json` and `compose.imported.json` into a protected directory. Stop the wizard with Ctrl+C. The override contains the target namespace, tenant, IRI base and import ID. It contains no database credentials.

For automation, substitute any source above. Each CLI invocation captures its own snapshot. Import repeats the checks. The following example uses the same offline archive for both steps.

```bash
set -e
umask 077
bws run -- migration/console-migrate analyze --dump /secure/console.dump --namespace console-import-01
bws run -- migration/console-migrate import --dump /secure/console.dump --namespace console-import-01 \
  --confirm-offline > /secure/migration-report.json
jq -e 'select(.status == "verified" and .counts == .verifiedCounts) | .activation' \
  /secure/migration-report.json > /secure/compose.imported.json
```

A blocked check or failed import returns a nonzero exit code. Staging failures appear on stderr before a report is available. If an import is interrupted or fails verification, keep the target offline. Investigate the cause and retry with a fresh namespace and unused tenant graph. The importer never merges into an occupied target.

## 4. Activate deliberately

Review the report and use the downloaded override on **every** subsequent deployment. Keep one API process. The API checks the supplied import ID against the verified marker and tenant graph. Retain the same CE endpoint and keys. Scheduled jobs can start writing as soon as the API starts.

For local Compose, configure `PULSAR_ADMIN_URL` to reach your existing broker. The optional standalone profile in a new project would create a new broker volume.

```bash
bws run -- docker compose -f docker-compose.yml -f /secure/compose.imported.json --profile full up -d --build
bws run -- curl --fail http://127.0.0.1:8001/ready
```

For production, set `VERSION` to a published v2.2 build containing the import guard and supply the [production settings](../docker-compose.prod.yml).

```bash
bws run -- docker compose -f docker-compose.prod.yml -f /secure/compose.imported.json up -d
bws run -- curl --fail http://127.0.0.1:8000/ready
```

Check database, scheduler and Pulsar readiness. Sign in, verify roles and environment access, test a saved broker connection and inspect audit history, metrics and notification state before reopening traffic.

## Rollback

Before any v2.2 writes, stop the new API and restart v1 from its original checkout, project, PostgreSQL connection or volumes, Redis and BWS settings. If v2.2 has processed jobs or accepted writes, freeze both sides and reconcile changes and delivery outcomes first. A direct switch back can lose updates or replay notifications. Keep backups until the rollback window closes.

## Rehearsal and legacy tooling

With the migration image built and `INDENTIADB_URL` pointing to disposable CE storage reachable from Docker, run `bws run -- migration/test-wizard.sh`. This creates synthetic databases, exercises all three routes, checks the override and reopens the original volume. The test namespaces remain on the disposable CE instance.

The older `migration/migrate-data.sh --dev` and `--prod` helpers are optional for operators who also need staged PostgreSQL 19 and Redis 8 volumes for a legacy installation. They require the original Compose project name as a second argument. Keep their backups protected and use `--volume` to select the staged PostgreSQL copy if needed. The v2.2 runtime uses neither PostgreSQL nor Redis.
