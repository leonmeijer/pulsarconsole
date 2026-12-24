# Pulsar Console

Find a growing backlog, open the affected topic and inspect messages without consuming them. Run Pulsar Console on its own or [embed it in a workspace](docs/workspace.md).

![License](https://img.shields.io/badge/license-MIT-blue.svg)
![React](https://img.shields.io/badge/React-19-61dafb.svg)
![TypeScript](https://img.shields.io/badge/TypeScript-7.1-3178c6.svg)
![Python](https://img.shields.io/badge/Python-3.15-3776ab.svg)

[Quick start](#quick-start) · [Screenshots](#screenshots) · [Send a message](#send-a-message) · [Knowledge graph](#operational-knowledge-graph)

[![Pulsar Console dashboard with cluster health, message rates and the largest topic backlogs](docs/screenshots/dashboard.png)](docs/screenshots/dashboard.png)

## What is Pulsar Console?

**Pulsar Console** is a comprehensive web-based management interface for [Apache Pulsar](https://pulsar.apache.org/), the cloud-native distributed messaging and streaming platform. It provides DevOps teams, developers, and platform engineers with an intuitive way to:

- **Monitor** cluster health, message throughput, and broker status in real-time
- **Manage** tenants, namespaces, topics, and subscriptions through a visual interface
- **Debug** message flow by browsing messages without consuming them
- **Administer** user access with role-based permissions
- **Operate** multiple Pulsar clusters (dev, staging, production) from a single dashboard

Unlike the basic Pulsar Manager, Pulsar Console offers a modern dark-themed UI, real-time updates, global search, and enterprise features like OIDC authentication and granular RBAC.

## What changed in v2.2

**Pulsar Console v2.2 runs on IndentiaDB Community Edition (CE) without PostgreSQL, Redis or Celery.** It adds an operational knowledge graph that connects Pulsar resources, measurements and Console permissions. Messages and payloads stay in Apache Pulsar.

| Version | Console storage | Background work |
|---|---|---|
| v1 | PostgreSQL | Redis, Celery workers and Beat |
| v2.0 | IndentiaDB CE | Redis, Celery workers and Beat |
| v2.1 | IndentiaDB CE | In-process scheduler with durable jobs in CE |
| v2.2 | IndentiaDB CE with typed RDF measurements and a versioned ontology | Same scheduler and durable jobs as v2.1 |

### Explore the operational knowledge graph

Open **Workspace → Knowledge Graph** at `/knowledge-graph` as a **global administrator**. Both views span all Pulsar tenants in the active environment.

- **Topology** — Search for a topic, inspect its backlog and message rates, then follow **Hosted by** to the broker or **Namespace** to related topics. Choose **Open topic** to inspect live Pulsar details. Producer, consumer and schema links appear when Pulsar reports them.
- **Access** — Follow a user to a role, a permission and its resource scope. This view shows explicit grants. The authorization service still determines effective access.

The page refreshes every 30 seconds. **Observed** shows the time of the latest published topic snapshot. With the default settings, the first broker collection runs after one minute.

The [read-only graph API](docs/ontology.md#explore-the-current-graph) returns JSON at `GET /api/v1/knowledge-graph?view=topology` and `GET /api/v1/knowledge-graph?view=access`. It flags partial results with `truncated: true` when a request exceeds 50,000 triples.

### How the ontology works

The [LinkML domain model](backend/app/ontology/pulsar.yaml) defines classes and relationships. The [Console profile](backend/app/ontology/console.yaml) specifies required fields and link checks. The build tools generate [OWL definitions](backend/app/ontology/pulsar.ttl) and [SHACL constraints](backend/app/ontology/shapes.ttl). At startup the API verifies the bundled files against the [version lock](backend/app/ontology/ontology.lock.json) and loads them into shared named graphs.

Each new measurement has its own RDF identifier. Rates, counts and timestamps are typed values, so SPARQL can filter them directly. The Console validates each snapshot before publishing it. Private control, audit and job records retain their existing encoding, including JSON literals.

The installation tenant slug identifies the owner of the [named graphs](docs/ontology.md#named-graphs). One installation can monitor multiple Apache Pulsar tenants. Keep the CE endpoint private and use separate CE instances for separate trust boundaries. See the [SPARQL examples](docs/ontology.md#query-published-data) for queries over published measurements and grants.

### What replaced Redis and Celery

Run **one API process per namespace**. Its asyncio scheduler collects metrics and delivers notifications. CE persists job schedules, leases and retries across restarts. The bounded cache, session rate limits and WebSocket event queues live in API memory and reset on restart.

The dashboard checks **Pulsar**, **IndentiaDB** and **Scheduler**. If it still shows Redis, check the API version at `/health` and the dependency checks at `/ready`. Confirm that the frontend and API are from the same release. See [storage and recovery](docs/indentiadb.md#execution-and-recovery) for delivery guarantees and deployment limits.

## Key Features

### Cluster Management
| Feature | Description |
|---------|-------------|
| **Multi-Environment Support** | Manage multiple Pulsar clusters with instant switching |
| **Real-time Dashboard** | Live cluster health, message rates, storage usage, and broker status |
| **Broker Monitoring** | View broker details, configuration, and health metrics |
| **Global Search** | Instantly find topics, subscriptions, consumers, namespaces, and brokers |

### Resource Management
| Feature | Description |
|---------|-------------|
| **Tenant Management** | Create, configure, and delete tenants with admin role assignment |
| **Namespace Management** | Configure retention, TTL, backlog policies, and replication |
| **Topic Management** | Create partitioned/non-partitioned topics, view statistics, configure policies |
| **Subscription Management** | Monitor backlogs, skip messages, reset cursors, peek at messages |

### Message Operations
| Feature | Description |
|---------|-------------|
| **Send message** | Compose text or JSON, validate against a schema and optionally draft with an OpenAI-compatible model |
| **Message Browser** | Inspect messages in subscriptions without consuming them |
| **Message Details** | View payload, properties, publish time, and message metadata |
| **Backlog Management** | Clear backlogs, skip messages, seek to timestamp |

#### Send a message

Open a persistent topic and choose **Send message**. For example, open
`/tenants/public/namespaces/default/topics/compare-01?compose=1` if that topic exists.
You need **produce** permission for the topic when RBAC is enabled.

1. Enter a message body of up to 256 KiB. Optionally add a key and a JSON object of string properties.
2. Select **Validate**. Editing the message, key, properties or schema invalidates the check.
3. Choose **Send message** once. The API reads the current schema again and revalidates the input. A successful response shows the broker's message ID. If delivery is uncertain, check **Browse** before trying again.

| Topic registry | Input and validation |
| --- | --- |
| No schema or STRING | Enter UTF-8 text or choose **JSON**. Paste an optional JSON Schema to check this draft only. **Use example schema** requires an integer `id`, so `{"id":42}` passes and `{"id":"42"}` fails. |
| JSON or AVRO | Use JSON input. The editor displays the registered version and definition. For an Avro record, include each declared field. Pulsar encodes the message for that version. |
| Other types | Sending is disabled. |

The composer does not register schemas. Schema references must resolve locally.
The configured Pulsar HTTP endpoint must expose the WebSocket producer at `/ws/v2/producer`
for topics without a schema and the REST producer at `/topics/persistent` for registered schemas.
The Console does not automatically retry a publish.

#### Optional AI drafts

Set `OPENAI_BASE_URL` (including the API prefix, e.g. `http://llm:8000/v1`) and
`OPENAI_MODEL` on the **API** service. If the endpoint requires authentication, inject
`OPENAI_API_KEY` via Bitwarden Secrets Manager. Keep only a `bws://<SECRET_ID>` reference
in local configuration. Recreate the API with `bws run -- docker compose up -d --force-recreate api`.

**Generate draft** calls the configured model's `/chat/completions` endpoint with your
instructions and the selected schema. Check that the model may receive both. The Console
excludes existing messages, the editor body, key and properties. Review and edit the result,
then validate and send it yourself. Without a configured model and endpoint, the editor
works without AI.

### Security & Access Control
| Feature | Description |
|---------|-------------|
| **OIDC Authentication** | Login via Zitadel, Keycloak, Auth0, Okta, Azure AD, etc. |
| **PKCE Support** | Secure browser-based authentication without client secrets |
| **Role-Based Access Control** | Granular permissions per user, role, and environment |
| **API Tokens** | Generate tokens for programmatic/CI/CD access |
| **Audit Logging** | Track all management operations with user attribution |

### Pulsar Authentication Management
| Feature | Description |
|---------|-------------|
| **Auth Status Dashboard** | View authentication/authorization status on the broker |
| **Permission Management** | Manage namespace and topic permissions for roles |
| **Superuser Management** | Configure and validate superuser access |

### User Experience
| Feature | Description |
|---------|-------------|
| **Favorites** | Quick access to frequently used resources |
| **Notifications** | Automatic alerts for consumer disconnects, broker issues, storage warnings |
| **Multiple Themes** | 8+ modern themes (Pulsar, Slate, Midnight, Obsidian, etc.) |
| **Responsive Design** | Works on desktop and tablet |
| **Authentication Guide** | Interactive guide for configuring Pulsar authentication |

## Screenshots

The examples follow orders through a local Pulsar cluster with sample traffic. Select an image to see the full-size capture.

### Topic detail

Open `shop/orders/order-created` to compare incoming and outgoing traffic. The subscription table shows which consumer group is falling behind.

[![Topic throughput and the backlog for each order-created subscription](docs/screenshots/topic-detail.png)](docs/screenshots/topic-detail.png)

<details>
<summary>Find a topic and inspect a message</summary>

Search for `order` to find related topics across namespaces.

[![Global search results for order, including order-created and order-shipped](docs/screenshots/global-search.png)](docs/screenshots/global-search.png)

Choose **Browse** on the topic and expand a JSON payload. Browsing leaves the subscription cursor in place.

[![Message browser showing an expanded order with its key, item count, total and currency](docs/screenshots/message-browser.png)](docs/screenshots/message-browser.png)

</details>

### Message composer

In **Send message**, review the saved schema beside the payload, set a message key and choose **Validate**. The editor enables sending once the message passes validation.

[![An order with three items passes validation against the saved topic schema](docs/screenshots/message-composer.png)](docs/screenshots/message-composer.png)

<details>
<summary>Define a JSON Schema, use suggestions and correct an invalid field</summary>

Open **JSON Schema** on the topic. This example requires an order ID, at least one item and a currency.

[![Topic schema editor defining orderId, items and currency for order-created](docs/screenshots/topic-schema.png)](docs/screenshots/topic-schema.png)

Press **Ctrl+Space** in the message body to see which fields the schema expects.

[![The JSON editor suggests the three required fields](docs/screenshots/schema-suggestions.png)](docs/screenshots/schema-suggestions.png)

Setting `items` to `0` violates the minimum. The editor marks the line and reports the field path. Correct the value and validate again.

[![The editor highlights line 3 and explains why zero items is invalid](docs/screenshots/validation-error.png)](docs/screenshots/validation-error.png)

</details>

<details>
<summary>Review an AI draft against a registered Pulsar schema</summary>

The [optional AI assistant](#optional-ai-drafts) uses the topic schema and your instructions. This example uses a local test endpoint that returns a fixed sample order. You can edit and validate the draft before sending it.

[![Draft for order ORD-1042 beside the registered JSON schema and the AI instructions](docs/screenshots/ai-draft.png)](docs/screenshots/ai-draft.png)

</details>

### Operational knowledge graph

In [Knowledge Graph](#explore-the-operational-knowledge-graph), select `order-created` to trace its producers, subscriptions and consumers. The side panel shows the topic’s traffic and backlog.

[![Topology of order-created with its broker, namespace, producers, subscriptions and consumers](docs/screenshots/knowledge-graph.png)](docs/screenshots/knowledge-graph.png)

<details>
<summary>Inspect the developer role and its permissions</summary>

Switch to **Access** and select `developer` to follow each explicit grant to its resource scope.

[![Access graph connecting the developer role to permissions and their resource scopes](docs/screenshots/graph-access.png)](docs/screenshots/graph-access.png)

</details>

### Administration and themes

<details>
<summary>Review audit events and Pulsar authentication</summary>

[![Audit log with message creation events for the sample order topics](docs/screenshots/audit-logs.png)](docs/screenshots/audit-logs.png)

| Authentication status | Configuration guide |
| --- | --- |
| [![Pulsar authentication status and pre-flight checks](docs/screenshots/auth-status.png)](docs/screenshots/auth-status.png) | [![Authentication guide with broker configuration options](docs/screenshots/auth-guide.png)](docs/screenshots/auth-guide.png) |

</details>

<details>
<summary>Compare all eight themes on the same topic list</summary>

| Pulsar Dark | Pulsar Light |
| --- | --- |
| [![Orders in Pulsar Dark](docs/screenshots/theme-pulsar-dark.png)](docs/screenshots/theme-pulsar-dark.png) | [![Orders in Pulsar Light](docs/screenshots/theme-pulsar-light.png)](docs/screenshots/theme-pulsar-light.png) |
| **Slate Dark** | **Slate Light** |
| [![Orders in Slate Dark](docs/screenshots/theme-slate-dark.png)](docs/screenshots/theme-slate-dark.png) | [![Orders in Slate Light](docs/screenshots/theme-slate-light.png)](docs/screenshots/theme-slate-light.png) |
| **Midnight** | **Obsidian** |
| [![Orders in Midnight](docs/screenshots/theme-midnight.png)](docs/screenshots/theme-midnight.png) | [![Orders in Obsidian](docs/screenshots/theme-obsidian.png)](docs/screenshots/theme-obsidian.png) |
| **Charcoal** | **Snowlight** |
| [![Orders in Charcoal](docs/screenshots/theme-charcoal.png)](docs/screenshots/theme-charcoal.png) | [![Orders in Snowlight](docs/screenshots/theme-snowlight.png)](docs/screenshots/theme-snowlight.png) |

</details>

## Quick Start

### Prerequisites

Use Node.js 26 LTS, Python 3.15, uv, Docker Compose v2.24 or newer and the Bitwarden Secrets Manager CLI. The development stack includes IndentiaDB Community Edition. One API process handles scheduled work and notifications. The optional `standalone` profile runs Pulsar 5.0.2.

### Upgrading an existing installation

For v2.1, back up CE and keep the same namespace and encryption key. The API reads legacy snapshots until a series has a typed batch. To convert historical JSON measurements, follow the [optional offline conversion](docs/ontology.md#upgrade-from-v20-or-v21).

For v2.0, stop Beat, drain queued and in-flight work, then stop all old writers. **Jobs held only in Redis cannot be imported.** Back up CE and retain the old volumes for rollback. Remove the old Compose volume override. Start v2.2 with the same CE volume, namespace and encryption key. The [storage guide](docs/indentiadb.md) covers restart behavior and delivery guarantees.

For v1, follow the [offline migration guide](docs/data-migration.md) and verify the imported data before switching namespaces. Never use `down -v` as an upgrade step.

The frontend now listens on container port 8080. The Compose URL stays at http://localhost:3000. Release images come from GHCR. Set `VERSION` to a published tag containing these changes before using production Compose.

### Local development

Clone the repository and run the following from the project root. Keep secrets in BWS. Local .env files may contain references such as `JWT_SECRET_KEY=bws://<SECRET_ID>`. Use matching environment variable names for BWS injection. Keep the existing encryption key when upgrading.

```bash
npm ci
make dev-install
bws run -- make docker-up
bws run -- make run
```

The backend defaults to the local CE endpoint at http://127.0.0.1:7001. The first start initializes the graph automatically. See [CE storage and recovery](docs/indentiadb.md). In a second terminal run `npm run dev` and open http://localhost:5173. To use an external broker, start only `bws run -- docker compose up -d indentiadb` and configure `PULSAR_ADMIN_URL`.

### Full stack in Docker

```bash
bws run -- docker compose --profile standalone --profile full up -d --build
```

Open the [dashboard](http://localhost:3000/dashboard) or [knowledge graph](http://localhost:3000/knowledge-graph). The API is on http://localhost:8001. Check [readiness](http://localhost:8001/ready) for database, scheduler and Pulsar health. For an external broker omit `--profile standalone` and point `PULSAR_ADMIN_URL` at a host reachable from the containers. Auto-provisioning only runs for an empty environment list. To add a connection later, open **Environment → Add Environment**, enter the admin URL and credentials, then use **Test** and **Create**.

### Checks and toolchain

```bash
npm run lint
npm run test:run
npm run build
bws run -- make test
```

The build runs the native TypeScript 7 compiler through the `typescript-compiler` npm alias. The `typescript` package stays on 6.0.3 for the JavaScript API required by typescript-eslint. Use `npm run typecheck` to run the build compiler directly. Commit both lockfiles when changing dependencies. Docker and CI install from these lockfiles.

### Production Compose

Set `VERSION` to a published v2 tag and `INDENTIADB_URL` to a dedicated CE service behind an authenticated HTTPS gateway. Configure BWS entries for `INDENTIADB_TOKEN`, `SECRET_KEY`, `JWT_SECRET_KEY` and `ENCRYPTION_KEY`. Supply the broker URL and configure OIDC before exposing the service. Without OIDC, the console runs with development administrator access. Use an existing TLS reverse proxy for public traffic.

```bash
bws run -- docker compose -f docker-compose.prod.yml up -d
```

---

## Authentication Configuration

Pulsar Console has **two independent authentication layers**:

1. **Console Authentication** — How users log in to the web UI
2. **Pulsar API Authentication** — How the Console connects to Pulsar brokers

### Quick Reference

| Scenario | Console Auth | Pulsar Auth | Use Case |
|----------|--------------|-------------|----------|
| Local development | Disabled | None | Quick testing |
| Internal team | OIDC (PKCE) | Token | Secure internal use |
| Production | OIDC (PKCE) | Token/OAuth | Full security |
| Open cluster | Disabled | None | Demo/playground |

---

## Console Authentication (User Login)

Controls how users authenticate to the Pulsar Console web interface.

### Option 1: No Authentication (Development)

Users can access the Console without logging in. A default admin user is created automatically.

```bash
# backend/.env
OIDC_ENABLED=false
```

**When to use:** Local development, demos, trusted networks.

### Option 2: OIDC with PKCE (Recommended)

Users authenticate via an OIDC provider using PKCE (Proof Key for Code Exchange). This is the most secure option for browser-based applications.

```bash
# backend/.env
OIDC_ENABLED=true
OIDC_ISSUER_URL=https://auth.example.com
OIDC_CLIENT_ID=pulsar-console
OIDC_USE_PKCE=true
# OIDC_CLIENT_SECRET is NOT required with PKCE
```

**Supported providers:** Zitadel, Keycloak, Auth0, Okta, Azure AD, Google, and any OpenID Connect compliant provider.

#### What is PKCE?

PKCE (Proof Key for Code Exchange) is a security extension to OAuth 2.0 designed for public clients (like browser-based SPAs) that cannot securely store a client secret.

```
┌─────────────────────────────────────────────────────────────┐
│  Traditional OAuth (NOT recommended for browsers)           │
│                                                             │
│  Browser ──► Backend ──► OIDC Provider                     │
│                 │                                           │
│                 └── Client Secret (exposed risk!)          │
└─────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────┐
│  PKCE Flow (Recommended)                                    │
│                                                             │
│  Browser ──► Backend ──► OIDC Provider                     │
│     │                         │                             │
│     └── code_verifier ────────┘                            │
│         (one-time, cryptographic proof)                    │
│                                                             │
│  ✓ No client secret needed                                 │
│  ✓ Secure against authorization code interception          │
└─────────────────────────────────────────────────────────────┘
```

#### OIDC Provider Setup

**Zitadel:**
1. Create a new Application (Type: Web)
2. Set Authentication Method to **PKCE**
3. Add Redirect URI: `http://localhost:8000/api/v1/auth/callback`
4. Copy the Client ID to your `.env`

**Keycloak:**
1. Create a new Client
2. Set Access Type to **public**
3. Enable **Standard Flow**
4. Set Valid Redirect URIs: `http://localhost:8000/api/v1/auth/callback`

**Auth0:**
1. Create a new Application (Type: Single Page Application)
2. PKCE is enabled by default for SPAs
3. Add Callback URL: `http://localhost:8000/api/v1/auth/callback`

### Option 3: OIDC with Client Secret

For environments where PKCE is not supported, you can use the traditional client secret flow.

```bash
# backend/.env
OIDC_ENABLED=true
OIDC_ISSUER_URL=https://auth.example.com
OIDC_CLIENT_ID=pulsar-console
OIDC_CLIENT_SECRET=bws://<SECRET_ID>
OIDC_USE_PKCE=false
```

**When to use:** Legacy OIDC providers that don't support PKCE.

### All Console Auth Environment Variables

| Variable | Description | Default |
|----------|-------------|---------|
| `OIDC_ENABLED` | Enable OIDC authentication | `false` |
| `OIDC_ISSUER_URL` | OIDC provider URL (e.g., `https://auth.example.com`) | — |
| `OIDC_CLIENT_ID` | OAuth client ID | — |
| `OIDC_CLIENT_SECRET` | OAuth client secret (optional with PKCE) | — |
| `OIDC_USE_PKCE` | Use PKCE flow (recommended) | `true` |
| `OIDC_SCOPES` | OAuth scopes to request | `openid profile email` |

---

## Pulsar API Authentication

Controls how the Console backend connects to Pulsar brokers. This is configured **per environment** in the UI.

### Option 1: No Authentication

For Pulsar clusters without authentication enabled.

```yaml
# Environment settings in UI
Auth Mode: none
```

### Option 2: Token Authentication

Use a static JWT token for authentication. This is the most common setup.

```yaml
# Environment settings in UI
Auth Mode: token
Token: eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9...
```

**Generating a Pulsar token:**
```bash
# Using pulsar-admin CLI
bin/pulsar tokens create --secret-key file:///path/to/secret.key \
    --subject admin

# Or using the Pulsar Docker container
docker exec -it pulsar bin/pulsar tokens create \
    --secret-key file:///pulsar/tokens/secret.key \
    --subject admin
```

### Option 3: OAuth/OIDC (Client Credentials)

For Pulsar clusters configured with OAuth authentication.

```yaml
# Environment settings in UI
Auth Mode: oidc
OIDC Mode: passthrough  # or console_only
```

**Note:** Pulsar uses **Client Credentials** flow (machine-to-machine), not PKCE. This is expected behavior since Pulsar clients are backend services, not interactive browser applications.

### Superuser Token

For managing Pulsar authentication settings (enabling/disabling auth, managing permissions), you can configure a separate superuser token:

```yaml
# Environment settings in UI
Superuser Token: eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9...
```

This token is used for privileged operations like:
- Viewing authentication status
- Managing namespace/topic permissions
- RBAC synchronization with Pulsar

---

## Environment Configuration

### Adding a New Environment

1. Navigate to **Settings > Environments**
2. Click **Add Environment**
3. Configure:

| Setting | Description | Example |
|---------|-------------|---------|
| Name | Display name | `Production` |
| Admin URL | Pulsar Admin REST API | `https://pulsar.example.com:8443` |
| Auth Mode | `none`, `token`, or `oidc` | `token` |
| Token | JWT token (if using token auth) | `eyJ...` |
| Superuser Token | Token for auth management | `eyJ...` |
| RBAC Enabled | Enable role-based permissions | `true` |

4. Click **Test Connection** to verify
5. Click **Save**

### Switching Environments

Use the environment selector in the top-right header to switch between configured clusters.

---

## Role-Based Access Control (RBAC)

Pulsar Console includes a built-in RBAC system for managing user permissions.

### Default Roles

| Role | Description |
|------|-------------|
| `superuser` | Full access to all features including user management |
| `admin` | Full access to Pulsar resources (tenants, namespaces, topics) |
| `operator` | Manage topics, subscriptions, and messages |
| `developer` | Read access plus message publishing |
| `viewer` | Read-only access to all resources |

### Permission Levels

| Resource | Actions |
|----------|---------|
| **Tenants** | `read`, `write`, `delete` |
| **Namespaces** | `read`, `write`, `delete` |
| **Topics** | `read`, `write`, `delete` |
| **Subscriptions** | `read`, `write`, `delete` |
| **Messages** | `read`, `write` |
| **Brokers** | `read` |
| **Settings** | `read`, `write` |
| **Users** | `read`, `write` |
| **Audit** | `read` |

### First User Behavior

When OIDC is enabled and no users exist:
1. The first user to log in is automatically assigned the **superuser** role
2. Subsequent users must be approved and assigned roles by an admin

### OIDC Group-to-Role Mapping

Automatically assign roles based on OIDC group membership. This enables seamless integration with your identity provider's group management.

#### Global Admin Groups

Users in specified OIDC groups are automatically granted global admin access:

```bash
# backend/.env
OIDC_ADMIN_GROUPS=admins,superusers,pulsar-admins
```

#### Configuration via Environment Variables

| Variable | Description | Default |
|----------|-------------|---------|
| `OIDC_ROLE_CLAIM` | OIDC claim containing user groups | `groups` |
| `OIDC_ADMIN_GROUPS` | Comma-separated list of admin groups | — |
| `OIDC_SYNC_ROLES_ON_LOGIN` | Sync roles on every login | `true` |

#### Configuration via UI

Navigate to **Settings > OIDC Groups** to configure:

1. **Role Claim** — The OIDC claim name containing user groups (e.g., `groups`, `roles`, `memberOf`)
2. **Global Admin Groups** — OIDC groups that grant full admin access
3. **Group-to-Role Mappings** — Map specific OIDC groups to Console roles

Example mappings:
- `developers` → `developer`
- `operations` → `operator`
- `platform-team` → `admin`

#### How It Works

```
┌─────────────────────────────────────────────────────────────┐
│  User Login Flow with Group Mapping                         │
│                                                             │
│  1. User authenticates via OIDC provider                   │
│  2. OIDC token contains groups claim:                      │
│     { "groups": ["developers", "platform-team"] }          │
│                                                             │
│  3. Console checks group mappings:                         │
│     - "developers" → assigns "developer" role              │
│     - "platform-team" → assigns "admin" role               │
│                                                             │
│  4. If sync_roles_on_login is enabled:                     │
│     - Roles not in current groups are removed              │
│     - Ensures role assignments stay in sync with IdP       │
└─────────────────────────────────────────────────────────────┘
```

#### OIDC Provider Configuration

**Keycloak:**
- Enable "Full group path" in client mappers
- Or configure a custom mapper for the `groups` claim

**Zitadel:**
- Groups are included automatically when configured in actions
- Or use roles with custom claims

**Auth0:**
- Configure a post-login Action to add groups to tokens
- Or use Auth0 Organizations for group management

---

## API Tokens

Generate API tokens for programmatic access (CI/CD, scripts, automation).

### Creating a Token

1. Navigate to **Settings > API Tokens**
2. Click **Create Token**
3. Configure name, expiration, and permissions
4. Copy the token (shown only once!)

### Using API Tokens

```bash
# Example: List tenants
curl -H "Authorization: Bearer <token>" \
  http://localhost:8000/api/v1/tenants

# Example: Get topic stats
curl -H "Authorization: Bearer <token>" \
  http://localhost:8000/api/v1/topics/public/default/my-topic/stats
```

---

## Configuration Reference

### Backend Environment Variables

| Variable | Description | Default |
|----------|-------------|---------|
| `INDENTIADB_URL` | IndentiaDB CE base URL | `http://127.0.0.1:7001` |
| `INDENTIADB_NAMESPACE` | Private storage namespace | `pulsar-console` |
| `INDENTIA_TENANT_SLUG` | Registered installation slug for domain graphs | Uses the namespace if valid |
| `IRI_BASE` | Instance IRI base, including any realm and trailing slash | `https://id.indentia.ai/` |
| `INDENTIADB_TOKEN` | Bearer token from BWS for the protected endpoint | — |
| `INDENTIADB_TIMEOUT` | HTTP timeout in seconds | `30` |
| `STATS_COLLECTION_INTERVAL` | Topic and subscription collection interval in seconds | `30` |
| `BROKER_STATS_INTERVAL` | Broker collection interval in seconds | `60` |
| `AGGREGATION_INTERVAL` | Tenant and namespace aggregation interval in seconds | `30` |
| `WORKERS` | Single API process including the scheduler | `1` |
| `JWT_SECRET_KEY` | JWT signing key | — |
| `OIDC_ENABLED` | Enable OIDC authentication | `false` |
| `OIDC_ISSUER_URL` | OIDC provider URL | — |
| `OIDC_CLIENT_ID` | OAuth client ID | — |
| `OIDC_CLIENT_SECRET` | OAuth client secret | — |
| `OIDC_USE_PKCE` | Use PKCE flow | `true` |
| `OIDC_ROLE_CLAIM` | OIDC claim containing user groups | `groups` |
| `OIDC_ADMIN_GROUPS` | Groups that grant global admin (comma-separated) | — |
| `OIDC_SYNC_ROLES_ON_LOGIN` | Sync roles from groups on login | `true` |
| `CORS_ORIGINS` | Allowed CORS origins | `http://localhost:5173` |
| `LOG_LEVEL` | Logging level | `INFO` |

See `backend/.env.example` for the complete list.

---

## Tech Stack

### Frontend
- React 19 with TypeScript
- Vite for build tooling
- TanStack Query for data fetching
- Tailwind CSS for styling
- Framer Motion for animations
- Recharts for visualizations

### Backend
- Python 3.15 with FastAPI
- IndentiaDB Community Edition via asynchronous SPARQL queries and updates
- LinkML, OWL and SHACL with RDFLib and pySHACL
- Bounded in-process cache and session rate limits
- Asyncio jobs with persistent IndentiaDB CE scheduling and retries

## Project Structure

```
pulsarconsole/
├── src/                    # React frontend
│   ├── api/               # API client and hooks
│   ├── components/        # Reusable UI components
│   ├── pages/             # Page components
│   ├── context/           # React context providers
│   └── hooks/             # Custom React hooks
├── backend/               # Python FastAPI backend
│   ├── app/
│   │   ├── api/          # REST API endpoints
│   │   ├── services/     # Business logic
│   │   ├── repositories/ # Data access layer
│   │   ├── models/       # Database models
│   │   ├── ontology/     # LinkML, OWL, SHACL, release lock and measurement conversion
│   │   ├── middleware/   # Auth & RBAC middleware
│   │   └── worker/       # Asyncio jobs
│   └── tests/             # API and CE integration tests
├── migration/             # Offline v1 import tools
├── docker-compose.yml     # Development setup
└── docker-compose.prod.yml # Production setup
```

## Contributing

Contributions are welcome! Please feel free to submit a Pull Request.

## License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

## Acknowledgments

- [Apache Pulsar](https://pulsar.apache.org/) — The distributed messaging platform
- [Lucide Icons](https://lucide.dev/) — Beautiful open source icons
