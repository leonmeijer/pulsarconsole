# Pulsar Console v2 storage

Version 2.2 uses IndentiaDB Community Edition over HTTP for all persistent Console data. Compose pins the CE image and persists its data directory in `indentiadb_data`. The API uses SPARQL through `/sparql` and `/update`. Messages remain on Pulsar.

## Execution and recovery

Run one API process per namespace. Its asyncio scheduler runs two independent loops for periodic work and notification delivery. Each WebSocket subscribes to a bounded in-memory event queue. A slow client may miss old refresh hints. The 16 MiB cache payload budget and the session rate limits are local and reset on process restart. Multiple API replicas would require coordinated cache invalidation, event distribution and shared limits.

The separate `jobs` graph stores the next due time, retry count, lease owner and last successful run. A conditional update claims an exact job state. Leases expire after 180 seconds, with a 150-second execution timeout. A restart picks up overdue work once and resumes the periodic schedule. Retention runs at 02:00, 03:00 and 04:00 UTC for measurements, audit records and notifications respectively. `/ready` reports database, scheduler and Pulsar health. The scheduler check covers both loops reaching the job store, not every downstream channel.

Each notification and its matching pending deliveries enter the control graph in the same conditional update as their queue entries. The API records each delivery result before retiring its job. A negative delivery response is retried after 30, 60 and 120 seconds, with four attempts in total. Completed entries are skipped on replay. A crash between an external send and recording the outcome can cause a repeat. Webhook consumers should deduplicate by notification ID per channel. A disabled channel ends its pending delivery without sending.

When upgrading from v2.0, stop accepting traffic, stop Beat and drain old queued, delayed and in-flight work before shutting down the old API and workers. Snapshot CE, keep the same namespace, encryption key and signing keys, and remove `docker-compose.migrated.yml` from the Compose file list. Start v2.2 with one API process. Startup recovers pending delivery records that predate the job graph. Tasks only present in the old Redis queue cannot be imported. Never run both schedulers against the same namespace.

## Operating the service

- Development exposes CE on the loopback interface and an internal storage network. Keep the development stack local.
- Production Compose expects an external, durable CE instance behind a gateway that enforces the configured bearer token. Restrict both query and update access to the Console. Use HTTPS. Validate that the gateway rejects anonymous access before connecting real data. Start with OIDC configured. Disabling OIDC grants development administrator access.
- Treat a namespace as a naming convention. CE graph names provide no access isolation. Use separate CE instances and volumes for separate trust boundaries. A single CE node is a single point of failure.
- The Kubernetes examples pin both application images to v2.2.0. Publish the images with tag `v2.2.0` or substitute a matching v2.2 build in the overlay first. Configure the external CE endpoint and credentials before deployment. The API returns HTTP 503 on `/ready` when CE cannot be read. `/health` remains independent of storage.
- Before a backup, drain jobs, stop writers, shut CE down cleanly and snapshot the complete data directory. Restore to a new isolated volume using the same image, namespace, encryption key and signing keys. Check `/ready`, environment IDs, permissions, a saved connection, audit records, task state and recent metrics before switching over.
- A v1 installation requires the [offline upgrade](data-migration.md). No v1 driver or Alembic revision is shipped in the v2 API image.

## Graphs and consistency

See the [ontology guide](ontology.md) for tenant graphs, typed observations and offline conversion. Private operational graphs retain the prefix `urn:pc:v2:<namespace>:`. The control graph holds environments, identities, roles, permissions, sessions, tokens, OIDC configuration and notifications. References are RDF edges. Other values use JSON literals to preserve types. The application validates references and uniqueness before a conditional SPARQL update. A stale revision yields HTTP 409. Reload before retrying and check any external broker operation before repeating it.

Audit events live in their own graph with a timestamp, actor, action and target. Scheduled collectors write immutable measurement graphs and publish a catalog entry after all pages are stored. The latest published snapshot for each environment and measurement type feeds the repositories. Topic paths include tenant and namespace. Collection and retention are separate tasks. A crash before publication can leave an unreferenced batch. Verify the catalog before reclaiming storage.

Every session reads the full control graph in ordered pages and checks its revision. This favors small installations. Measure latency with representative user, session and notification counts before scaling. Concurrent control writes share one revision. Large imports must fit the server's update and HTTP request limits. Run the integration tests only on a disposable CE instance. They create a fresh namespace per test.
