#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
base=${PYTHON_IMAGE:-python:3.15-slim}
if [[ -z ${API_IMAGE:-} ]]; then
    API_IMAGE=pulsar-console-api:migration-builder
    docker build -t "$API_IMAGE" --target builder --build-arg "PYTHON_IMAGE=$base" backend
fi
if [[ -z ${LEGACY_IMAGE:-} ]]; then
    LEGACY_IMAGE=pulsar-console-pg19:migration-builder
    docker build -t "$LEGACY_IMAGE" --build-arg "PYTHON_IMAGE=$base" migration/pg19
fi
docker build --build-arg "API_IMAGE=$API_IMAGE" --build-arg "LEGACY_IMAGE=$LEGACY_IMAGE" \
    -t "${MIGRATOR_IMAGE:-pulsarconsole-migrate:local}" -f migration/Dockerfile .
