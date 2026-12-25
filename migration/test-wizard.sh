#!/usr/bin/env bash
# Synthetic sources only. Use a disposable CE endpoint reachable from the Docker network.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${INDENTIADB_URL:?Set the disposable CE endpoint}"
export MIGRATOR_IMAGE=${MIGRATOR_IMAGE:-pulsarconsole-migrate:local}
export PG16_IMAGE=${PG16_IMAGE:-postgres:16-alpine}
export ENCRYPTION_KEY="synthetic-key-$RANDOM"
unset INDENTIA_TENANT_SLUG INDENTIADB_NAMESPACE
project=upgrade-$$-$RANDOM
volume=${project}_postgres_data
db=""
temp=$(mktemp -d)
cleanup() {
    if [[ -n $db ]]; then docker rm -fv "$db" >/dev/null || true; fi
    docker volume rm "$volume" >/dev/null || true
    if [[ $network != none ]]; then docker network rm "$project" >/dev/null || true; fi
    rm -rf "$temp"
}
network=none
if [[ ${1:-all} == all ]]; then
    docker network create --internal "$project" >/dev/null
    network=$project
fi
if docker volume inspect "$volume" >/dev/null 2>&1; then exit 1; fi
trap cleanup EXIT
trap 'exit 1' INT TERM
start() {
    db=$(docker run --name "$project" -d --network "$network" -v "$volume:/var/lib/postgresql/data" \
        -e POSTGRES_USER=pulsar -e POSTGRES_DB=pulsar_console -e POSTGRES_HOST_AUTH_METHOD=trust "$PG16_IMAGE")
    for _ in {1..90}; do
        if docker exec "$db" pg_isready -qh 127.0.0.1 -U pulsar -d pulsar_console; then return; fi
        sleep 1
    done
    exit 1
}
sql() { docker exec -i -u postgres "$db" psql -XqAt -v ON_ERROR_STOP=1 -U pulsar -d pulsar_console "$@"; }
schema() {
    docker run --rm --network "container:$db" \
        -e DATABASE_URL=postgresql+asyncpg://pulsar@127.0.0.1:5432/pulsar_console \
        --entrypoint alembic "$MIGRATOR_IMAGE" upgrade "$1"
}
run_import() {
    local target="$project-$1"
    shift
    migration/console-migrate import "$@" --namespace "$target" --confirm-offline >"$temp/report"
    jq -e --arg ns "$target" '.status=="verified" and .counts==.verifiedCounts and
        (.counts|length)==17 and .counts.users==1 and .counts.topic_stats==1 and
        .activation.services.api.environment.INDENTIADB_NAMESPACE==$ns and
        (.activation.services.api.environment.INDENTIADB_IMPORT_ID|length)==36' "$temp/report"
    jq '.activation' "$temp/report" >"$temp/activation.json"
    docker compose -f docker-compose.yml -f "$temp/activation.json" --profile full config --quiet
}
start
schema 003
sql <migration/fixtures/base.sql
cipher=$(docker run --rm --network none -e ENCRYPTION_KEY --entrypoint /opt/venv/bin/python "$MIGRATOR_IMAGE" \
    -c 'from app.core.security import encrypt_value; print(encrypt_value("synthetic-value"))')
sql <<<"UPDATE environments SET token_encrypted='$cipher'"
if [[ ${1:-all} == all ]]; then
    sql <<'SQL'
CREATE ROLE console_reader LOGIN;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO console_reader;
CREATE TABLE separate_app (v integer);
INSERT INTO separate_app VALUES (42);
SQL
    export PGUSER=console_reader PGHOST="$project" PGDATABASE=pulsar_console PG_SOURCE_NETWORK="$project" PGSSLMODE=disable
    migration/console-migrate analyze --external --namespace "$project-external" | jq -e '.status=="compatible" and .revision=="003" and (.activation|not)'
    run_import external --external
    [[ $(sql -c "SELECT version_num||v FROM alembic_version,separate_app") == 00342 ]]
    docker exec -u postgres "$db" pg_dump -Fc -U pulsar -d pulsar_console >"$temp/v1.dump"
    run_import dump --dump "$temp/v1.dump"
fi
schema head
sql <migration/fixtures/channels.sql
sql <<<"UPDATE notification_channels SET config_encrypted='$cipher'; UPDATE notification_deliveries SET status='sent'"
if [[ ${1:-all} == all ]]; then
    sql <migration/backoffice-okd-schema.sql
    sql <<'SQL'
INSERT INTO public.alembic_version VALUES ('20260301_000000');
INSERT INTO public.okd_environments
    (id, name, env_type, status, pipeline_id, created_by_id, created_at, updated_at)
SELECT '00000000-0000-0000-0000-000000000022', 'example-preview', 'dev_test', 'ready', 42, id, now(), now()
FROM public.users;
SQL
    docker exec -u postgres "$db" pg_dump -Fc -U pulsar -d pulsar_console >"$temp/backoffice.dump"
    if migration/console-migrate analyze --dump "$temp/backoffice.dump" --namespace "$project-rejected"; then
        echo 'A stock import accepted a Backoffice archive.' >&2
        exit 1
    fi
    migration/console-migrate import --backoffice --dump "$temp/backoffice.dump" \
        --namespace "$project-backoffice" --confirm-offline >"$temp/report"
    jq -e '.status=="verified" and .counts==.verifiedCounts and .counts.okd_environments==1' "$temp/report"
    [[ $(sql -c "SELECT env_type FROM okd_environments WHERE pipeline_id=42") == dev_test ]]
    sql -c "DELETE FROM public.alembic_version WHERE version_num='20260301_000000'; DROP TABLE public.okd_environments"
fi
docker stop "$db" >/dev/null
docker rm -v "$db" >/dev/null
db=""
run_import compose --compose "$project"
jq -e '.encryptedFields==2 and (.counts|all(.[]; .==1))' "$temp/report"
# A rollback must reopen the untouched original including its encrypted values.
start
[[ $(sql -c "SELECT display_name FROM users") == Zoë ]]
[[ $(sql -c "SELECT token_encrypted FROM environments") == "$cipher" ]]
echo "Wizard import and rollback verified."
