# The migration process and Alembic have separate Python environments.
ARG API_IMAGE=pulsar-console-api:local
ARG LEGACY_IMAGE=pulsar-console-pg19:local
FROM ${API_IMAGE} AS api
FROM ${LEGACY_IMAGE}
WORKDIR /migration
COPY --from=api /opt/venv /opt/venv
COPY backend/app /app/app
COPY migration/pg19/alembic ./alembic
COPY migration/pg19/alembic.ini migration/import_v1.py migration/wizard.py migration/wizard.html ./
ENV PYTHONPATH=/app PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
USER 10001
ENTRYPOINT ["/opt/venv/bin/python", "/migration/wizard.py"]
