# Pulsar Console API

Modern FastAPI backend for Apache Pulsar Console.

## Quick Start

Use Python 3.15, uv and the BWS CLI. See the [root guide](../README.md#quick-start) for the v2 data migration and container configuration.

Run from the repository root. Start the API, worker and scheduler in separate terminals. The [CE storage guide](../docs/indentiadb.md) describes the local endpoint on port 7001, production configuration and graph layout.

```bash
bws run -- make docker-up
make dev-install
bws run -- make run
bws run -- make run-worker
bws run -- make run-beat
```

### API Documentation

- Swagger UI: http://localhost:8000/docs
- ReDoc: http://localhost:8000/redoc
- OpenAPI JSON: http://localhost:8000/openapi.json

## Project Structure

```
backend/
├── app/
│   ├── __init__.py
│   ├── main.py              # FastAPI application entry point
│   ├── config.py            # Configuration management
│   │
│   ├── api/                 # API routes
│   │   ├── __init__.py
│   │   ├── deps.py          # Dependency injection
│   │   └── v1/
│   │       ├── __init__.py
│   │       ├── environment.py
│   │       ├── tenants.py
│   │       ├── namespaces.py
│   │       ├── topics.py
│   │       ├── subscriptions.py
│   │       ├── brokers.py
│   │       ├── messages.py
│   │       └── audit.py
│   │
│   ├── models/              # Pydantic resources
│   │   ├── __init__.py
│   │   ├── base.py
│   │   ├── environment.py
│   │   ├── audit.py
│   │   └── stats.py
│   │
│   ├── schemas/             # Pydantic models
│   │   ├── __init__.py
│   │   ├── common.py
│   │   ├── environment.py
│   │   ├── tenant.py
│   │   ├── namespace.py
│   │   ├── topic.py
│   │   ├── subscription.py
│   │   ├── broker.py
│   │   └── audit.py
│   │
│   ├── services/            # Business logic
│   │   ├── __init__.py
│   │   ├── pulsar_admin.py  # Pulsar Admin API client
│   │   ├── cache.py         # Redis cache service
│   │   ├── environment.py
│   │   ├── tenant.py
│   │   ├── namespace.py
│   │   ├── topic.py
│   │   ├── subscription.py
│   │   ├── broker.py
│   │   ├── message_browser.py
│   │   └── audit.py
│   │
│   ├── repositories/        # Data access layer
│   │   ├── __init__.py
│   │   ├── base.py
│   │   ├── environment.py
│   │   ├── audit.py
│   │   ├── stats.py
│   │   └── aggregation.py
│   │
│   ├── worker/              # Celery tasks
│   │   ├── __init__.py
│   │   ├── celery_app.py
│   │   └── tasks/
│   │       ├── __init__.py
│   │       ├── stats_collection.py
│   │       ├── aggregation.py
│   │       └── cleanup.py
│   │
│   ├── core/                # Core utilities
│   │   ├── __init__.py
│   │   ├── database.py      # Database connection
│   │   ├── redis.py         # Redis connection
│   │   ├── security.py      # Encryption utilities
│   │   ├── logging.py       # Structured logging
│   │   └── exceptions.py    # Custom exceptions
│   │
│   └── middleware/          # FastAPI middleware
│       ├── __init__.py
│       ├── logging.py
│       └── error_handler.py
│
├── tests/                   # Test suite
│   ├── __init__.py
│   ├── conftest.py
│   ├── unit/
│   ├── integration/
│   └── property/
│
├── pyproject.toml           # Project configuration
├── Dockerfile
├── .env.example
└── README.md
```

## Testing and quality

Start a disposable CE service and set `TEST_INDENTIADB_URL` to its base URL (default in Make is `http://127.0.0.1:7001`). From the repository root, use `bws run -- make test` or `bws run -- make test-cov`. Run `make lint` for Ruff and strict mypy checks. To install only runtime dependencies from `backend/uv.lock`, run `make install`.

## License

Apache License 2.0
