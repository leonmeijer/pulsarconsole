# Migrate existing Pulsar Console data

V2 stores Console data in IndentiaDB Community Edition. Redis still carries cache entries, queued tasks and results. The upgrade is offline. PostgreSQL runs only as an isolated import source.

For the stock PostgreSQL 16 and Redis 7 installation, use all steps below. If you have already upgraded to PostgreSQL 19 and Redis 8 with the v1 volume override, skip the staging script and go to **Import into CE** after stopping all writers and backing up the volumes. If your source already runs schema `008_notification_channels` on a different volume, use an isolated copy of that container for the import, and select the correct Redis volume when switching over. A fresh installation can use the normal quick start. For an external database, a shared PostgreSQL cluster, custom roles, tablespaces or custom Redis persistence, use the database operator's migration procedure.

## Prepare a maintenance window

- Identify the original Compose project name with `docker compose ls -a` and check `docker volume ls`. The two source volumes must be named `<project>_postgres_data` and `<project>_redis_data`. The example uses `pulsarconsole`. Substitute your actual project name throughout.
- Keep the previous checkout, images, independent backups and BWS entries available. Preserve `ENCRYPTION_KEY` to read stored connection and channel credentials. For production, keep `POSTGRES_PASSWORD` and the other application secrets in BWS.
- Reserve space for a temporary PostgreSQL 16 copy, both new volumes, a logical dump, Redis archive and temporary sort files. The backups contain sensitive data. Use a protected, encrypted filesystem for `BACKUP_ROOT` (defaults to `~/.local/share/pulsarconsole/backups`).
- Block user traffic, pause scheduled jobs, drain running workers and stop all writers, including any locally started processes. Stop the old stack cleanly with its original Compose file. Keep the volumes. Do not start version 19 on the original database volume.

## Run the migration

Run commands from the repository root with Bash, Docker and the BWS CLI. Stop the old installation from its original checkout first. Run the scripts from v2. They build the offline image in `migration/pg19` by default. To use a prebuilt copy of that image, set `MIGRATION_IMAGE`. The optional image overrides are `PG16_IMAGE`, `PG19_IMAGE`, `REDIS8_IMAGE` and `PYTHON_IMAGE`.

### Development

The previous development stack uses Redis snapshots and the default development database password.

```bash
export COMPOSE_PROJECT_NAME=pulsarconsole
bws run -- migration/migrate-data.sh --dev "$COMPOSE_PROJECT_NAME"
```

### Production

The production configuration uses Redis append-only persistence. If you used the optional nginx profile, stop that profile too. Set `VERSION` to a published application release containing the new Compose changes before bringing services back up.

```bash
export COMPOSE_PROJECT_NAME=pulsarconsole
bws run -- migration/migrate-data.sh --prod "$COMPOSE_PROJECT_NAME"
```

## Verify the staged volumes

Wait for the script to exit successfully and print both verified target names. Source volumes are mounted read-only. The script starts PostgreSQL 16 on a temporary copy, exports `pulsar_console` and restores the dump in a transaction on PostgreSQL 19. It compares SHA-256 digests of the sorted rows of every public table and sequence state before running `alembic upgrade head` and `alembic current --check-heads`. It restores the Redis archive into a new volume, compares the files and starts Redis 8 to verify loading. No migration container publishes a port.

The printed backup directory contains `console.dump`, `source.sha256`, `restored.sha256` and `redis.tar`. Keep it outside version control. The digest files describe database contents before schema changes. The new volumes are `<project>_postgres_data_pg19` and `<project>_redis8_data`.

**Keep both Compose files selected for all future starts, stops and upgrades.** The second file declares the migrated Redis volume as external. The v1 database is defined separately in the offline tooling only. Use the same project name every time. For a persistent setting, configure `COMPOSE_FILE` in your deployment environment and omit explicit `-f` arguments, which take precedence over that setting.

## Import into CE

Use Python 3.15 and uv. Start only the isolated PostgreSQL copy and the empty CE service. In production, set `COMPOSE_FILE=docker-compose.prod.yml:docker-compose.migrated.yml`, supply the v2 image tag, the protected `INDENTIADB_URL` and the matching `INDENTIADB_TOKEN` through BWS. Omit the local `up -d --wait indentiadb` line in production. The importer runs on the host. The default local URL is http://127.0.0.1:7001.

```bash
export COMPOSE_PROJECT_NAME=pulsarconsole
base=docker-compose.yml  # use docker-compose.prod.yml for production
export COMPOSE_FILE=$base:docker-compose.migrated.yml
bws run -- docker compose up -d --wait indentiadb
bws run -- docker compose -f "$base" -f migration/compose.source.yml --profile migration up -d --wait postgres
source_id=$(bws run -- docker compose -f "$base" -f migration/compose.source.yml --profile migration ps -q postgres)
test -n "$source_id" && (
  cd backend &&
  bws run -- uv run --locked python ../migration/import_v1.py "$source_id" --namespace console-import-01
)
```

The importer reads the 17 application tables in a read-only repeatable-read transaction using `psql` inside the source container. It requires the final v1 schema and a fresh namespace distinct from the currently configured one. It verifies configuration records, audit counts and measurement batches before marking the import verified. Compare the printed counts against the backup. A failure leaves the namespace offline. Use a new name for a retry. The process needs memory for the control graph and the latest measurements for each series.

## Switch over

Continue only after a successful import and review of the counts. Stop the PostgreSQL copy, set the verified namespace for every v2 process and persist the same choice in the deployment configuration. If BWS provides this setting, update it there before starting the services. Retain the old encryption and signing keys. Keep the migration profile disabled during normal operation.

```bash
bws run -- docker compose -f "$base" -f migration/compose.source.yml --profile migration stop postgres
export INDENTIADB_NAMESPACE=console-import-01
```

For development on macOS or Linux, use the following commands. Include `--profile standalone` if you also run the bundled Pulsar broker.

```bash
export COMPOSE_FILE=docker-compose.yml:docker-compose.migrated.yml
bws run -- docker compose --profile full up -d --build
bws run -- docker compose --profile full ps -a
curl --fail http://localhost:8001/ready
```

For production on Linux, use the production file.

```bash
export COMPOSE_FILE=docker-compose.prod.yml:docker-compose.migrated.yml
bws run -- docker compose up -d
bws run -- docker compose ps -a
curl --fail http://localhost:8000/ready
```

Check that all three readiness checks are true, inspect existing environments, permissions, history and notifications, and test a saved broker connection. Check worker health and task processing before reopening traffic. Redis expirations continue during downtime. Workers and scheduled tasks can write as soon as they start.

## Failure and rollback

On error, keep traffic closed. The script refuses to overwrite an existing target. Treat any target from an unsuccessful run as incomplete. Inspect the error, retain the backups and move incomplete data aside under your normal recovery procedure before retrying. Never delete the source volumes.

Before new writes, roll back by stopping the upgraded stack with the override still selected, unsetting `COMPOSE_FILE` and starting the previous release with its original Compose file, project name, PostgreSQL 16 and Redis 7 volumes. If the new stack has accepted writes or consumed tasks, freeze both sides and reconcile the changes first. Reverting directly can lose new data or replay tasks.

## Rehearse on isolated fixtures

These tests require Docker, Bash and jq. Set `TEST_INDENTIADB_URL` to a disposable CE service and install uv to include the final CE import. Each run creates a separate namespace that remains on that test instance. They create temporary projects, exercise both old and new database versions, restart each volume and verify a rollback. They do not use the installation's data.

```bash
export TEST_INDENTIADB_URL=http://127.0.0.1:7001
bws run -- migration/test-data-migration.sh --dev
bws run -- migration/test-data-migration.sh --prod
```
