#!/usr/bin/env bash
# Offline migration of the stock Pulsar Console Compose volumes.
set -euo pipefail
umask 077

fail() { echo "Migration aborted: $*" >&2; exit 1; }

[[ $# == 2 && $2 =~ ^[a-z0-9][a-z0-9_-]*$ ]] ||
    fail "usage: $0 --dev|--prod COMPOSE_PROJECT_NAME"
case $1 in
    --dev) appendonly=no; export POSTGRES_PASSWORD=pulsar ;;
    --prod) [[ -n ${POSTGRES_PASSWORD:-} && $POSTGRES_PASSWORD != bws://* ]] ||
        fail "supply POSTGRES_PASSWORD through the process environment"
        appendonly=yes ;;
    *) fail "choose --dev or --prod" ;;
esac
source_volume="${2}_postgres_data"
target_volume="${source_volume}_pg19"
redis_source="${2}_redis_data"
redis_target="${2}_redis8_data"
pg16=${PG16_IMAGE:-postgres:16-alpine}
pg19=${PG19_IMAGE:-postgres:19-alpine}
redis8=${REDIS8_IMAGE:-redis:8-alpine}
root=$(cd "$(dirname "$0")/.." && pwd)

check_offline() {
    local writers volume
    for volume in "$source_volume" "$redis_source"; do
        writers=$(docker ps -q --filter "volume=$volume")
        [[ -z $writers ]] || fail "stop all containers using $volume first"
    done
}
for volume in "$source_volume" "$redis_source"; do
    docker volume inspect "$volume" >/dev/null || fail "missing source $volume"
done
check_offline
for volume in "$target_volume" "$redis_target"; do
    if docker volume inspect "$volume" >/dev/null 2>&1; then
        fail "target $volume already exists"
    fi
done

backup_root=${BACKUP_ROOT:-$HOME/.local/share/pulsarconsole/backups}
mkdir -p "$backup_root"
backup=$(mktemp -d "$backup_root/$2.XXXXXXXX")
echo "Private backup directory: $backup"
scratch=$(docker volume create)
old=
new=
cache=
cleanup() {
    if [[ -n $cache ]]; then docker rm -fv "$cache" >/dev/null || true; fi
    if [[ -n $new ]]; then docker rm -fv "$new" >/dev/null || true; fi
    if [[ -n $old ]]; then docker rm -fv "$old" >/dev/null || true; fi
    docker volume rm "$scratch" >/dev/null || true
}
trap cleanup EXIT
trap 'exit 1' INT TERM

create_target() {
    # Docker can return an existing volume if another process won the race.
    local owner
    docker volume create --label "pulsarconsole.migration=$scratch" "$1" >/dev/null
    owner=$(docker volume inspect -f '{{index .Labels "pulsarconsole.migration"}}' "$1")
    [[ $owner == "$scratch" ]] || fail "target $1 was created by another process"
}

wait_for_postgres() {
    for _ in {1..120}; do
        # The entrypoint starts a socket-only server during initdb.
        if docker exec "$1" pg_isready -qh 127.0.0.1 -U pulsar -d pulsar_console; then return; fi
        [[ $(docker inspect -f '{{.State.Running}}' "$1") == true ]] || break
        sleep 1
    done
    fail "PostgreSQL did not start on $1"
}

sql() {
    docker exec -i -u postgres "$1" psql -XqAt -v ON_ERROR_STOP=1 -U pulsar -d pulsar_console
}

# Stream canonical rows inside the container. Only the digest leaves it.
fingerprint() {
    docker exec -i -u postgres "$1" sh -eo pipefail -c '
        psql -XqAt -v ON_ERROR_STOP=1 -U pulsar -d pulsar_console | sha256sum
    ' <<'SQL'
SET TIME ZONE 'UTC';
SET DateStyle TO ISO;
SELECT format('SELECT %L; COPY (SELECT row_to_json(t)::text COLLATE "C" FROM public.%I t ORDER BY 1) TO STDOUT',
              tablename, tablename)
FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename COLLATE "C"
\gexec
SELECT format('SELECT %L, last_value, is_called FROM public.%I', sequencename, sequencename)
FROM pg_sequences WHERE schemaname = 'public' ORDER BY sequencename COLLATE "C"
\gexec
SQL
}

echo "Copying offline $source_volume into an isolated PostgreSQL 16 instance"
docker run --rm --network none -v "$source_volume:/source:ro" \
    -v "$scratch:/var/lib/postgresql/data" --entrypoint sh "$pg16" -ec '
        [ "$(cat /source/PG_VERSION)" = 16 ] &&
        [ ! -e /source/postmaster.pid ] && [ -z "$(ls -A /source/pg_tblspc)" ] ||
            { echo "Expected a cleanly stopped PostgreSQL 16 volume without external tablespaces" >&2; exit 1; }
        cp -a /source/. /var/lib/postgresql/data/
    '
check_offline
old=$(docker run -d --network none -v "$scratch:/var/lib/postgresql/data" "$pg16")
wait_for_postgres "$old"
supported=$(sql "$old" <<'SQL'
SELECT current_setting('server_version_num')::int / 10000 = 16
   AND to_regclass('public.alembic_version') IS NOT NULL
   AND to_regclass('public.environments') IS NOT NULL
   AND NOT EXISTS (SELECT FROM pg_database WHERE NOT datistemplate AND datname NOT IN ('postgres','pulsar_console'))
   AND NOT EXISTS (SELECT FROM pg_roles WHERE rolname !~ '^pg_' AND rolname <> 'pulsar');
SQL
)
[[ $supported == t ]] || fail "expected a dedicated Pulsar Console Compose database and role"

docker exec -u postgres "$old" pg_dump -Fc -U pulsar -d pulsar_console > "$backup/console.dump.partial"
mv "$backup/console.dump.partial" "$backup/console.dump"
fingerprint "$old" > "$backup/source.sha256"
docker stop -t 60 "$old" >/dev/null

# Dev persists snapshots. Production uses a multipart append-only log.
docker run --rm --network none -v "$redis_source:/data:ro" --entrypoint sh "$redis8" -ec '
    if [ "$1" = yes ]; then
        test -s /data/appendonlydir/appendonly.aof.manifest || { echo "Missing production Redis AOF" >&2; exit 1; }
    elif [ -d /data/appendonlydir ]; then
        echo "Unexpected AOF in development volume. Check --dev/--prod." >&2; exit 1
    fi
    tar -C /data -cf - .
' sh "$appendonly" > "$backup/redis.tar.partial"
mv "$backup/redis.tar.partial" "$backup/redis.tar"

# Build from this checkout unless the operator supplied the matching release image.
image=${MIGRATION_IMAGE:-}
if [[ -z $image ]]; then
    image=$(docker build -q --build-arg "PYTHON_IMAGE=${PYTHON_IMAGE:-docker.io/library/python:3.15-slim}" "$root/migration/pg19")
fi
check_offline
create_target "$target_volume"
echo "Restoring into $target_volume. If migration fails, keep this volume offline for inspection."
new=$(docker run -d --network none -v "$target_volume:/var/lib/postgresql" \
    -e POSTGRES_USER=pulsar -e POSTGRES_PASSWORD -e POSTGRES_DB=pulsar_console "$pg19")
wait_for_postgres "$new"
[[ $(sql "$new" <<< "SELECT current_setting('server_version_num')::int / 10000") == 19 ]] ||
    fail "expected a PostgreSQL 19 target"
docker exec -i -u postgres "$new" pg_restore --single-transaction --exit-on-error \
    -U pulsar -d pulsar_console < "$backup/console.dump"
fingerprint "$new" > "$backup/restored.sha256"
cmp "$backup/source.sha256" "$backup/restored.sha256" || fail "restored data differs"
echo "Table and sequence contents match. Applying application migrations."
export PGPASSWORD="$POSTGRES_PASSWORD"
docker run --rm --network "container:$new" -e PGPASSWORD \
    -e DATABASE_URL=postgresql+asyncpg://pulsar@127.0.0.1:5432/pulsar_console \
    --entrypoint sh "$image" -ec 'alembic upgrade head && alembic current --check-heads'
sql "$new" <<< 'ANALYZE;'
docker stop -t 60 "$new" >/dev/null
check_offline

echo "Restoring Redis into $redis_target"
create_target "$redis_target"
docker run -i --rm --network none -v "$redis_source:/source:ro" -v "$redis_target:/data" \
    --entrypoint sh "$redis8" -ec 'tar -C /data -xf - && diff -qr /source /data' < "$backup/redis.tar"
cache=$(docker run -d --network none -v "$redis_target:/data" "$redis8" \
    redis-server --appendonly "$appendonly" --aof-load-truncated no)
for _ in {1..120}; do
    if [[ $(docker exec "$cache" redis-cli --raw ping) == PONG ]]; then break; fi
    [[ $(docker inspect -f '{{.State.Running}}' "$cache") == true ]] || fail "Redis restore failed"
    sleep 1
done
docker exec "$cache" redis-cli --raw INFO server | grep -q '^redis_version:8\.' || fail "expected Redis 8"
[[ $(docker exec "$cache" redis-cli --raw ping) == PONG ]] || fail "Redis failed to load data"
docker stop -t 60 "$cache" >/dev/null
check_offline
echo "Verified $target_volume and $redis_target. Continue with the offline CE import in docs/data-migration.md before starting $2."
