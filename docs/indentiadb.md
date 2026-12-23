# Pulsar Console v2 storage

The API and Celery workers use IndentiaDB Community Edition over HTTP. Development Compose pins the CE image and persists its data directory in `indentiadb_data`. The backend sends SPARQL to `/sparql` and `/update`. It requires neither an Elasticsearch compatibility endpoint nor an additional SQL database. Redis 8 remains the cache, Celery broker and result store. Pulsar owns the messages.

## Operating the service

- Development exposes CE on the loopback interface and an internal storage network. Keep the development stack local. Use the same `INDENTIADB_NAMESPACE` for the API, worker and scheduler.
- Production Compose expects an external, durable CE instance behind a gateway that enforces the bearer token from BWS. Restrict both query and update access to the Console. Use HTTPS. Validate that the gateway rejects anonymous access before connecting real data. Start with OIDC configured. Disabling OIDC grants development administrator access.
- Treat a namespace as a naming convention. CE graph names provide no access isolation. Use separate CE instances and volumes for separate trust boundaries. A single CE node is a single point of failure.
- The Kubernetes examples pin both application images to v2.0.0. Publish the images with tag `v2.0.0` or substitute a matching v2 build in the overlay first. Configure the external CE endpoint and credentials before deployment. The API returns HTTP 503 on `/ready` when CE cannot be read. `/health` remains independent of storage.
- Before a backup, drain jobs, stop writers, shut CE down cleanly and snapshot the complete data directory. Restore to a new isolated volume using the same image, namespace and BWS keys. Check `/ready`, environment IDs, permissions, a saved connection, audit records, task state and recent metrics before switching over. Back up Redis separately.
- A v1 installation requires the [offline upgrade](data-migration.md). No v1 driver or Alembic revision is shipped in the v2 API image.

## Graphs and consistency

All identifiers share the prefix `urn:pc:v2:<namespace>:`. The control graph holds environments, identities, roles, permissions, sessions, tokens, OIDC configuration and notifications. References are RDF edges. Other values use JSON literals to preserve types. The application validates references and uniqueness before a conditional SPARQL update. A stale revision yields HTTP 409. Reload before retrying and check any external broker operation before repeating it.

Audit events live in their own graph with a timestamp, actor, action and target. Workers write immutable measurement graphs and publish a catalog entry after all pages are stored. The latest published snapshot for each environment and measurement type feeds the repositories. Topic paths include tenant and namespace. Collection and retention are separate tasks. A crash before publication can leave an unreferenced batch. Verify the catalog before reclaiming storage.

Every session reads the full control graph in ordered pages and checks its revision. This favors small installations. Measure latency with representative user, session and notification counts before scaling. Concurrent control writes share one revision. Large imports must fit the server's update and HTTP request limits. Run the integration tests only on a disposable CE instance. They create a fresh namespace per test.
