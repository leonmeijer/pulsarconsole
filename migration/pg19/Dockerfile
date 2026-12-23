# Only for the offline v1 upgrade tool. Never part of the Console image.
ARG PYTHON_IMAGE=python:3.15-slim
FROM ${PYTHON_IMAGE}
WORKDIR /migration
RUN pip install --no-cache-dir alembic==1.20.1 asyncpg==0.32.0 sqlalchemy==2.1.10 greenlet==3.5.6
COPY alembic.ini ./
COPY alembic ./alembic
