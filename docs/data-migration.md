# Migrate existing Pulsar Console data

Use this procedure once for the previous stock Docker Compose installation with PostgreSQL 16 and Redis 7. A fresh installation can use the normal quick start. For an external database, a shared PostgreSQL cluster, custom roles, tablespaces or custom Redis persistence, use the database operator's migration procedure.

## Prepare a maintenance window

- Identify the original Compose project name with `docker compose ls -a` and check `docker volume ls`. The two source volumes must be named `<project>_postgres_data` and `<project>_redis_data`. The example uses `pulsarconsole`. Substitute your actual project name throughout.
- Keep the previous checkout, images, independent backups and BWS entries available. Preserve `ENCRYPTION_KEY` to read stored connection and channel credentials. For production, keep `POSTGRES_PASSWORD` and the other application secrets in BWS.
- Reserve space for a temporary PostgreSQL 16 copy, both new volumes, a logical dump, Redis archive and temporary sort files. The backups contain sensitive data. Use a protected, encrypted filesystem for `BACKUP_ROOT` (defaults to `~/.local/share/pulsarconsole/backups`).
- Block user traffic, pause scheduled jobs, drain running workers and stop all writers, including any locally started processes. Stop the old stack cleanly with its original Compose file. Keep the volumes. Do not start version 19 on the original database volume.

## Run the migration

Run commands from the repository root with Bash, Docker and the BWS CLI. The script builds the migration image from the current backend by default. To use a matching published backend image, set `MIGRATION_IMAGE`. The optional image overrides are `PG16_IMAGE`, `PG19_IMAGE`, `REDIS8_IMAGE` and `PYTHON_IMAGE`.

### Development

The previous development stack uses Redis snapshots and the default development database password.

```bash
export COMPOSE_PROJECT_NAME=pulsarconsole
bws run -- docker compose -f docker-compose.yml --profile full stop
bws run -- scripts/migrate-data.sh --dev "$COMPOSE_PROJECT_NAME"
```

### Production

The production configuration uses Redis append-only persistence. If you used the optional nginx profile, stop that profile too. Set `VERSION` to a published application release containing the new Compose changes before bringing services back up.

```bash
export COMPOSE_PROJECT_NAME=pulsarconsole
bws run -- docker compose -f docker-compose.prod.yml --profile with-nginx stop
bws run -- scripts/migrate-data.sh --prod "$COMPOSE_PROJECT_NAME"
```

## Verify and switch over

Wait for the script to exit successfully and print both verified target names. Source volumes are mounted read-only. The script starts PostgreSQL 16 on a temporary copy, exports `pulsar_console` and restores the dump in a transaction on PostgreSQL 19. It compares SHA-256 digests of the sorted rows of every public table and sequence state before running `alembic upgrade head` and `alembic current --check-heads`. It restores the Redis archive into a new volume, compares the files and starts Redis 8 to verify loading. No migration container publishes a port.

The printed backup directory contains `console.dump`, `source.sha256`, `restored.sha256` and `redis.tar`. Keep it outside version control. The digest files describe database contents before schema changes. The new volumes are `<project>_postgres_data_pg19` and `<project>_redis8_data`.

**Keep both Compose files selected for all future starts, stops and upgrades.** The second file declares the new volumes as external so Compose requires them to exist. Use the same project name every time. For a persistent setting, configure `COMPOSE_FILE` in your deployment environment and omit explicit `-f` arguments, which take precedence over that setting.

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

Confirm the migration job exited successfully, inspect existing environments, permissions, history and notifications, and test a saved broker connection. Check worker health and task processing before reopening traffic. Redis expirations continue during downtime. Workers and scheduled tasks can write as soon as they start.

## Failure and rollback

On error, keep traffic closed. The script refuses to overwrite an existing target. Treat any target from an unsuccessful run as incomplete. Inspect the error, retain the backups and move incomplete data aside under your normal recovery procedure before retrying. Never delete the source volumes.

Before new writes, roll back by stopping the upgraded stack with the override still selected, unsetting `COMPOSE_FILE` and starting the previous release with its original Compose file, project name, PostgreSQL 16 and Redis 7 volumes. If the new stack has accepted writes or consumed tasks, freeze both sides and reconcile the changes first. Reverting directly can lose new data or replay tasks.

## Rehearse on isolated fixtures

These tests require Docker, Bash and jq. They create temporary projects, exercise both old and new database versions, restart each volume and verify a rollback. They do not use the installation's data.

```bash
bws run -- scripts/test-data-migration.sh --dev
bws run -- scripts/test-data-migration.sh --prod
```
