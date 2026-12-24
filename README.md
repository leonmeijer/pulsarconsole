<p align="center">
  <img src="public/favicon.svg" alt="" width="56" height="56">
</p>

<h1 align="center">Pulsar Console</h1>

<p align="center">
  <strong>A web console for Apache Pulsar.</strong><br>
  Track broker health, find subscriptions falling behind, and inspect messages from your browser.
</p>

<p align="center">
  <a href="https://github.com/leonmeijer/pulsarconsole/releases/latest"><img src="https://img.shields.io/github/v/release/leonmeijer/pulsarconsole" alt="Latest release"></a>
  <a href="https://github.com/leonmeijer/pulsarconsole/actions/workflows/checks.yml"><img src="https://github.com/leonmeijer/pulsarconsole/actions/workflows/checks.yml/badge.svg?branch=main" alt="Build and test checks"></a>
  <a href="https://github.com/leonmeijer/pulsarconsole"><img src="https://img.shields.io/badge/Star%20on%20GitHub-24292f?logo=github&amp;logoColor=white" alt="Star on GitHub"></a>
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#what-you-can-do">Features</a> ·
  <a href="#screenshots">Screenshots</a> ·
  <a href="#deploy-and-upgrade">Deploy and upgrade</a>
</p>

![Pulsar Console dashboard with broker health, message rates, and subscription backlog](docs/screenshots/dashboard.png)

## Quick start

Run the development stack with Docker Compose and a configured [Bitwarden Secrets Manager CLI](https://bitwarden.com/help/secrets-manager-cli/). Compose builds the Console and starts a standalone Pulsar broker, PostgreSQL, and Redis. This configuration grants local administrator access without sign-in. Use it on a trusted development machine.

```bash
git clone https://github.com/leonmeijer/pulsarconsole.git
cd pulsarconsole
bws run -- docker compose --profile standalone --profile full up -d --build
```

Open [Tenants](http://localhost:3000/tenants) and select **public** to explore the local broker. Check [API readiness](http://localhost:8001/ready) for the PostgreSQL, Redis, and Pulsar connections. It reports `"status": "ready"` when all three respond.

The default host ports are `3000` for the Console, `8001` for the API, `5434` for PostgreSQL, `6379` for Redis, and `8080` and `6650` for Pulsar. Free those ports or override the bindings if another service uses them.

Stop the stack with `down` to keep its volumes.

```bash
bws run -- docker compose --profile standalone --profile full down
```

### Connect an existing Pulsar cluster

Omit the `standalone` profile when you use an existing broker. In the Console, choose **Environment → Add Environment**. Enter the Pulsar Admin API URL as seen from the API container and select the authentication mode. Click **Test**, then **Create**. Use the environment selector in the header to switch clusters.

For a new installation, set `PULSAR_ADMIN_URL` before startup to provision the initial environment automatically. The API only provisions an environment this way when its environment list is empty.

## What you can do

| Task | In the Console |
| --- | --- |
| Follow cluster health | Check broker status, producer and consumer counts, message rates, throughput, and backlog. |
| Find and inspect a topic | Search across resources, then open a topic to see its statistics, subscriptions, and message browser. Peek at messages without advancing the subscription cursor. |
| Manage resources | Create tenants and partitioned topics, set namespace retention and backlog policies, and manage subscription cursors. |
| Operate several clusters | Switch environments from the header and save frequently used resources as favorites. |
| Control access and review changes | Configure OpenID Connect (OIDC), assign roles per environment, and trace management operations in the audit log. |
| Respond to broker and consumer events | Review notifications in the Console and configure notification channels. |

## Screenshots

| Topic details | Global search |
| --- | --- |
| [![Topic statistics, subscriptions, and message browser](docs/screenshots/topic-detail.png)](docs/screenshots/topic-detail.png) | [![Search results grouped by Pulsar resource](docs/screenshots/global-search.png)](docs/screenshots/global-search.png) |

<details>
<summary>Authentication, audit logs, notifications, and themes</summary>

| Broker authentication | Configuration guide |
| --- | --- |
| ![Broker authentication status](docs/screenshots/auth-status.png) | ![Pulsar authentication configuration guide](docs/screenshots/auth-guide.png) |

| Audit log | Notifications |
| --- | --- |
| ![Management operations in the audit log](docs/screenshots/audit-logs.png) | ![Health and consumer notifications](docs/screenshots/notifications1.png) |

| Dark themes | Light themes |
| --- | --- |
| [Pulsar Dark](docs/screenshots/theme-pulsar-dark.png) · [Slate Dark](docs/screenshots/theme-slate-dark.png) · [Midnight](docs/screenshots/theme-midnight.png) · [Obsidian](docs/screenshots/theme-obsidian.png) · [Charcoal](docs/screenshots/theme-charcoal.png) | [Pulsar Light](docs/screenshots/theme-pulsar-light.png) · [Slate Light](docs/screenshots/theme-slate-light.png) · [Snowlight](docs/screenshots/theme-snowlight.png) |

</details>

## Deploy and upgrade

### Upgrade an existing installation

Follow the [Compose data migration guide](docs/data-migration.md) before upgrading an installation that uses PostgreSQL 16 or Redis 7. The migration backs up and verifies both stores, then runs the database schema migrations. Retain the original volumes and the same encryption key. Once you switch to the new volumes, include `docker-compose.migrated.yml` in subsequent Compose commands for that installation.

### Deploy with release images

The production Compose file uses `pulsar-console-api` and `pulsar-console-ui` images from GitHub Container Registry. The published images target `linux/amd64`. Choose a published [release tag](https://github.com/leonmeijer/pulsarconsole/releases) for `VERSION`. Set `PULSAR_ADMIN_URL` and configure [Console sign-in](#console-sign-in) before exposing the service. Put a TLS reverse proxy in front of the Console.

Store `POSTGRES_PASSWORD`, `SECRET_KEY`, `JWT_SECRET_KEY`, and `ENCRYPTION_KEY` in Bitwarden Secrets Manager. Inject any Redis password and Pulsar credentials from the same project. Keep secret values out of `.env` files.

```bash
VERSION=v1.8.0 bws run -- docker compose -f docker-compose.prod.yml up -d
```

The Console listens on host port `3000` and the API on `8000` in production Compose.

## Authentication and permissions

The Console uses OIDC to sign users in. Each environment has its own settings for how the API authenticates to Pulsar.

### Console sign-in

Register `https://<console-host>/login` as a redirect URI with your identity provider. The URI must match the browser-facing Console URL. Set the issuer and client ID, and enable PKCE in the provider and the Console.

```dotenv
OIDC_ENABLED=true
OIDC_ISSUER_URL=https://auth.example.com
OIDC_CLIENT_ID=pulsar-console
OIDC_USE_PKCE=true
```

If your provider requires a client secret, store it as `OIDC_CLIENT_SECRET` in BWS and pass it to the API service. Apply the same approach to other secrets needed by your deployment.

### Pulsar broker access

Choose an authentication mode for each environment. Use token authentication for a broker that expects a Pulsar token. OIDC environments can use a service account token in `console_only` mode or forward the user's token in `passthrough` mode. Configure a separate superuser token when you need to manage broker permissions.

### Roles and group mapping

The first OIDC user becomes a global administrator. Administrators can assign the built-in `superuser`, `admin`, `operator`, `developer`, and `viewer` roles to users for each environment. Use **Settings → OIDC Groups** to map identity-provider groups to roles and choose whether to sync assignments on login.

### API tokens

Create a scoped token in **Settings → API Tokens** and store it in BWS. The token is shown once. The API accepts it as a bearer token. See the [backend guide](backend/README.md) for API documentation and [the environment example](backend/.env.example) for settings.

## Develop locally

Use Node.js 26, Python 3.15, uv, and Docker Compose. From the repository root, install the locked dependencies and start the backend.

```bash
npm ci
make dev-install
bws run -- make docker-up
bws run -- make migrate
bws run -- make run
```

In another terminal, run `bws run -- npm run dev` and open [the Vite development server](http://localhost:5173). For background jobs, start the worker and scheduler in separate terminals with `bws run -- make run-worker` and `bws run -- make run-beat`.

The UI uses React, TypeScript, Vite, Tailwind CSS, and TanStack Query. The API uses FastAPI and SQLAlchemy with PostgreSQL. Redis handles caching and Celery queues. Start in [`src/`](src/) for UI work and [`backend/`](backend/) for API work.

## Contribute

If Pulsar Console is useful to you, [give it a star on GitHub](https://github.com/leonmeijer/pulsarconsole). To report a bug or propose a change, [open an issue](https://github.com/leonmeijer/pulsarconsole/issues/new). Include your Console and Pulsar versions and the steps to reproduce the behavior. Screenshots help with UI issues.

Run the checks for the area you change before opening a pull request.

```bash
npm run lint
npm run test:run
npm run build
bws run -- make test
```

Use the native TypeScript compiler via `npm run typecheck`. The `typescript` package remains on version 6 for the JavaScript API used by typescript-eslint. Update the relevant lockfile when you change dependencies.

## Licensing

The project has historically been described as MIT-licensed. The [backend package metadata](backend/pyproject.toml) declares Apache-2.0. The repository currently has no root license file.
