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
    if migration/migrate-data.sh "$mode" "$project" >"$temp/refusal" 2>&1; then
        echo "Expected migration refusal" >&2
        exit 1
    fi
    grep -F "$1" "$temp/refusal"
}

if [[ -z ${MIGRATION_IMAGE:-} ]]; then
    MIGRATION_IMAGE=$(docker build -q --build-arg "PYTHON_IMAGE=${PYTHON_IMAGE:-docker.io/library/python:3.15-slim}" migration/pg19)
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
INSERT INTO permissions (id, action, resource_level) VALUES (gen_random_uuid(), 'read', 'topic');
INSERT INTO roles (id, environment_id, name) SELECT gen_random_uuid(), id, 'fixture-reader' FROM environments;
INSERT INTO role_permissions (id, role_id, permission_id, resource_pattern)
SELECT gen_random_uuid(), r.id, p.id, 'public/default/*' FROM roles r CROSS JOIN permissions p;
INSERT INTO user_roles (id, user_id, role_id, assigned_by)
SELECT gen_random_uuid(), u.id, r.id, u.id FROM users u CROSS JOIN roles r;
INSERT INTO api_tokens (id, user_id, name, token_hash, token_prefix, scopes)
SELECT gen_random_uuid(), id, 'Test', 'fixture-hash', 'fixture', ARRAY['read'] FROM users;
INSERT INTO sessions (id, user_id, access_token_hash, expires_at, is_revoked)
SELECT gen_random_uuid(), id, 'fixture-session', now() + interval '1 hour', true FROM users;
INSERT INTO oidc_providers (id, environment_id, issuer_url, client_id, group_role_mappings, admin_groups)
SELECT gen_random_uuid(), id, 'https://example.invalid', 'test', '{"readers":"fixture-reader"}', ARRAY['administrators'] FROM environments;
INSERT INTO notification_deliveries (id, notification_id, channel_id)
SELECT gen_random_uuid(), n.id, c.id FROM notifications n CROSS JOIN notification_channels c;
INSERT INTO subscription_stats (id, environment_id, tenant, namespace, topic, subscription, msg_backlog)
SELECT gen_random_uuid(), id, 'public', 'default', 'events', 's1', 42 FROM environments;
INSERT INTO broker_stats (id, environment_id, broker_url) SELECT gen_random_uuid(), id, 'http://example.invalid' FROM environments;
INSERT INTO aggregations (id, environment_id, aggregation_type, aggregation_key)
SELECT gen_random_uuid(), id, 'tenant', 'public' FROM environments;
INSERT INTO audit_events (id, action, resource_type, resource_id, status, user_id, user_email)
SELECT gen_random_uuid(), 'read', 'topic', 'events', 'success', id::text, email FROM users;
SQL
fi
stop_db

migration/migrate-data.sh "$mode" "$project"
expect_refusal 'already exists'
test -s "$BACKUP_ROOT"/"$project".*/console.dump
test -s "$BACKUP_ROOT"/"$project".*/redis.tar
cmp "$BACKUP_ROOT"/"$project".*/source.sha256 "$BACKUP_ROOT"/"$project".*/restored.sha256

# Catch accidental changes to either Compose volume mapping.
for base in docker-compose.yml docker-compose.prod.yml; do
    VERSION=v2-test INDENTIADB_URL=http://indentiadb:7001 INDENTIADB_TOKEN=fixture \
        SECRET_KEY=fixture ENCRYPTION_KEY=fixture JWT_SECRET_KEY=fixture \
        docker compose --profile migration -p "$project" -f "$base" -f docker-compose.migrated.yml -f migration/compose.source.yml config --format json |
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
if [[ -n ${TEST_INDENTIADB_URL:-} ]]; then
    (cd backend && INDENTIADB_URL="$TEST_INDENTIADB_URL" uv run --locked python ../migration/import_v1.py "$db" --namespace "test-$project") |
        jq -e --arg mode "$mode" '
            .environments == 1 and .users == 1 and .topic_stats == 1 and .notifications == 1
            and ($mode != "--prod" or (length == 17 and all(.[]; . == 1)))'
fi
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
