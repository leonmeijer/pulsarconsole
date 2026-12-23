#!/usr/bin/env bash
# End-to-end test. All data, containers and volumes belong to this invocation.
set -euo pipefail
cd "$(dirname "$0")/.."
temp=$(mktemp -d)
export BACKUP_ROOT="$temp/backups"
export PG16_IMAGE=${PG16_IMAGE:-postgres:16-alpine}
export PG19_IMAGE=${PG19_IMAGE:-postgres:19-alpine}
export REDIS7_IMAGE=${REDIS7_IMAGE:-redis:7-alpine}
export REDIS8_IMAGE=${REDIS8_IMAGE:-redis:8-alpine}
# Exercise reserved URL characters with a disposable fixture, never a real credential.
export POSTGRES_PASSWORD="test:@/%#-$RANDOM"
mode=${1:---prod}
case $mode in
    --prod) appendonly=yes; revision=008_notification_channels ;; # v1.7.0
    --dev) appendonly=no; revision=003; export POSTGRES_PASSWORD=pulsar ;;
    *) exit 1 ;;
esac
project="pc-migration-$$-$RANDOM"
source_volume="${project}_postgres_data"
target_volume="${source_volume}_pg19"
redis_source="${project}_redis_data"
redis_target="${project}_redis8_data"
volumes=("$source_volume" "$target_volume" "$redis_source" "$redis_target")
db=

cleanup() {
    if [[ -n $db ]]; then docker rm -fv "$db" >/dev/null || true; fi
    docker volume rm "${volumes[@]}" >/dev/null 2>&1 || true
    rm -rf "$temp"
}
for volume in "${volumes[@]}"; do
    if docker volume inspect "$volume" >/dev/null 2>&1; then exit 1; fi
done
trap cleanup EXIT
trap 'exit 1' INT TERM

start_db() {
    db=$(docker run -d --network none -v "$1" -e POSTGRES_USER=pulsar \
        -e POSTGRES_PASSWORD -e POSTGRES_DB=pulsar_console -e POSTGRES_INITDB_ARGS=--auth-host=scram-sha-256 "$2")
    for _ in {1..120}; do
        if docker exec "$db" pg_isready -qh 127.0.0.1 -U pulsar -d pulsar_console; then return; fi
        sleep 1
    done
    echo "Database did not start" >&2
    exit 1
}
stop_db() {
    docker stop -t 60 "$db" >/dev/null
    docker rm -v "$db" >/dev/null
    db=
}
start_redis() {
    db=$(docker run -d --network none -v "$1:/data" "$2" redis-server --appendonly "$appendonly")
    for _ in {1..60}; do
        if [[ $(docker exec "$db" redis-cli ping) == PONG ]]; then return; fi
        sleep 1
    done
    exit 1
}
sql() {
    docker exec -i -u postgres "$db" psql -XqAt -v ON_ERROR_STOP=1 -U pulsar -d pulsar_console
}
expect_refusal() {
    if scripts/migrate-data.sh "$mode" "$project" >"$temp/refusal" 2>&1; then
        echo "Expected migration refusal" >&2
        exit 1
    fi
    grep -F "$1" "$temp/refusal"
}

if [[ -z ${MIGRATION_IMAGE:-} ]]; then
    MIGRATION_IMAGE=$(docker build -q --build-arg "PYTHON_IMAGE=${PYTHON_IMAGE:-docker.io/library/python:3.15-slim}" backend)
fi
export MIGRATION_IMAGE
expect_refusal 'missing source'
start_redis "$redis_source" "$REDIS7_IMAGE"
docker exec "$db" redis-cli -n 1 RPUSH celery fixture-task
docker exec "$db" redis-cli -n 2 SET fixture-result completed
stop_db
start_db "$source_volume:/var/lib/postgresql/data" "$PG16_IMAGE"
expect_refusal 'stop all containers'
PGPASSWORD="$POSTGRES_PASSWORD" docker run --rm --network "container:$db" -e PGPASSWORD \
    -e DATABASE_URL=postgresql+asyncpg://pulsar@127.0.0.1:5432/pulsar_console \
    --entrypoint alembic "$MIGRATION_IMAGE" upgrade "$revision"
sql <<'SQL'
INSERT INTO users (id, email, subject, issuer, display_name)
VALUES (gen_random_uuid(), 'fixture@example.invalid', 'test', 'test', 'Zoë');
INSERT INTO environments (id, name, admin_url, auth_mode, token_encrypted, is_active)
VALUES (gen_random_uuid(), 'Local', 'http://example.invalid', 'token', 'fixture-ciphertext', true);
INSERT INTO topic_stats (id, environment_id, tenant, namespace, topic, backlog_size)
SELECT gen_random_uuid(), id, 'public', 'default', 'events', 9007199254740993 FROM environments;
INSERT INTO notifications (id, type, severity, title, message, extra_data)
VALUES (gen_random_uuid(), 'test', 'info', 'test', E'line 1\nline 2', '{"tags":["one","two"]}');
CREATE SEQUENCE test_sequence START 41;
SELECT nextval('test_sequence');
SQL
if [[ $mode == --prod ]]; then
    sql <<'SQL'
UPDATE users SET is_global_admin = TRUE;
INSERT INTO notification_channels (id, name, channel_type, config_encrypted, created_by_id)
SELECT gen_random_uuid(), 'Alerts', 'webhook', 'fixture-channel-ciphertext', id FROM users;
SQL
fi
stop_db

scripts/migrate-data.sh "$mode" "$project"
expect_refusal 'already exists'
test -s "$BACKUP_ROOT"/"$project".*/console.dump
test -s "$BACKUP_ROOT"/"$project".*/redis.tar
cmp "$BACKUP_ROOT"/"$project".*/source.sha256 "$BACKUP_ROOT"/"$project".*/restored.sha256

# Catch accidental changes to either Compose volume mapping.
for base in docker-compose.yml docker-compose.prod.yml; do
    SECRET_KEY=fixture ENCRYPTION_KEY=fixture JWT_SECRET_KEY=fixture \
        docker compose -p "$project" -f "$base" -f docker-compose.migrated.yml config --format json |
        jq -e --arg vol "$target_volume" --arg cache "$redis_target" '
            .volumes.postgres_data == {name: $vol, external: true}
            and .volumes.redis_data == {name: $cache, external: true}
            and (.services.redis.volumes | any(.source == "redis_data" and .target == "/data"))
            and (.services.postgres.volumes | any(.source == "postgres_data" and .target == "/var/lib/postgresql"))'
done

start_redis "$redis_target" "$REDIS8_IMAGE"
[[ $(docker exec "$db" redis-cli -n 1 LPOP celery) == fixture-task ]]
[[ $(docker exec "$db" redis-cli -n 2 GET fixture-result) == completed ]]
stop_db
start_redis "$redis_source" "$REDIS7_IMAGE"
[[ $(docker exec "$db" redis-cli -n 1 LINDEX celery 0) == fixture-task ]]
stop_db

start_db "$target_volume:/var/lib/postgresql" "$PG19_IMAGE"
if [[ $mode == --prod ]]; then
    [[ $(sql <<'SQL'
SELECT u.is_global_admin AND c.config_encrypted = 'fixture-channel-ciphertext'
FROM users u JOIN notification_channels c ON c.created_by_id = u.id WHERE c.name = 'Alerts';
SQL
) == t ]]
fi
[[ $(sql <<'SQL'
SELECT current_setting('server_version_num')::int / 10000 = 19
   AND (SELECT display_name = 'Zoë' AND theme_mode = 'system' FROM users)
   AND (SELECT e.is_shared AND e.is_active AND e.token_encrypted = 'fixture-ciphertext'
               AND e.auth_mode = 'token' AND t.backlog_size = 9007199254740993
        FROM environments e JOIN topic_stats t ON t.environment_id = e.id)
   AND (SELECT updated_at IS NOT NULL AND message = E'line 1\nline 2'
               AND extra_data->'tags'->>1 = 'two' FROM notifications)
   AND to_regclass('public.notification_channels') IS NOT NULL
   AND nextval('test_sequence') = 42;
SQL
) == t ]]
stop_db

# Simulate a rollback before accepting writes on the new installation.
start_db "$source_volume:/var/lib/postgresql/data" "$PG16_IMAGE"
[[ $(sql <<< 'SELECT version_num FROM alembic_version') == "$revision" ]]
[[ $(sql <<'SQL'
SELECT current_setting('server_version_num')::int / 10000 = 16
   AND (SELECT display_name = 'Zoë' FROM users)
   AND (SELECT token_encrypted = 'fixture-ciphertext' FROM environments)
   AND nextval('test_sequence') = 42;
SQL
) == t ]]
echo "PostgreSQL 16 → 19 and Redis 7 → 8 migration and rollback checks passed ($mode)"
