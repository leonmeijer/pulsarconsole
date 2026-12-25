# Pulsar Console as a workspace module

The normal entry point is `/dashboard`. For local development, open
`/examples/workspace.html` on the Vite origin. This example hosts a real Pulsar
document using the same API as the standalone console. The example is excluded
from the production bundle.

## Register Pulsar in a host

Fetch `GET /api/v1/integrations/fabrica/manifest` from the configured Pulsar
origin. The public response describes the module ID `pulsar`, prefix `/pulsar`,
protocol `indentia.workspace/1`, configured OIDC audience (or null) and screens.
The host owns the trusted module list and origin. A screen listing grants no access.
Filter the menu using the host's app entitlement and screen permissions.

For a React host, use [WorkspaceFrame](../src/workspace/WorkspaceFrame.tsx) with
its [registry helpers](../src/workspace/registry.ts). Give its container a height.
Keep the registration stable between renders.

```tsx
<WorkspaceFrame
  module={pulsar}
  origin="https://pulsar.example.org"
  path="/pulsar/tenants"
  theme="dark"
  locale="nl"
  onRoute={rememberLastScreen}
/>
```

The `path` prop requests navigation. Record the reported path for restore or
deep links separately to keep the running guest mounted. The frame checks the
source window, exact origin, protocol, app and screen. After twelve seconds
without a handshake it offers retry and a standalone link.

### Fabrica

Fabrica uses a static product registry. To register the guest in a Fabrica checkout,
include `pulsar` in the `App` union and product list, map its prefix to `/pulsar`,
and supply the trusted origin in the guest endpoint configuration. Map the
manifest labels to the host's translation keys. Preserve `object` and
`detailOnly` when constructing its screens. Grant app access through the
platform catalog before making the product visible. A Pulsar tenant is a
broker resource, independent of the platform tenant.

An example host target is `/fabrica/werkruimte/pulsar/tenants`. The corresponding
guest URL is `/pulsar/tenants?embed=fabrica&workspaceProtocol=1`. Opening that URL
in a top-level window keeps standalone navigation. The host owns the header,
navigation and footer. The guest keeps its breadcrumbs, search and domain actions.

| Direction | Event | Data |
| --- | --- | --- |
| Guest to host | `ready` | Protocol and app ID |
| Host to guest | `context` | Light or dark theme and locale (en, nl, de) |
| Guest to host | `route-change` | Registered path, excluding filters and fragment |

All events include `protocol`, `app` and `type`. Theme changes are temporary.
Locale updates the document language. Screen copy remains English. No messages
carry session credentials, role grants, message bodies or search terms.
Pulsar checks its own authentication and permissions. When authentication is
required, sign in through the standalone tab and retry the guest. Hosting across
sites depends on browser storage policy and the deployment's identity setup.

For a detail screen, the host receives one entity ID, for example
`/pulsar/namespaces/v1.cHVibGlj` for the namespaces of tenant `public`.
Each resource name is UTF-8 encoded as unpadded base64url, in hierarchy order,
separated by dots after `v1.`. These identifiers are readable by the host.
If the entity exceeds Fabrica's 160-character limit, the host remembers the
tenant list and the guest stays on the detail page.

### Origins and deployment

Same-origin hosting is the default. For a separate host, set the frontend Docker
build argument `VITE_FABRICA_ORIGIN` to one exact HTTPS origin without a trailing
slash. The build pins the browser handshake and the nginx frame policy on
`/pulsar/` to that origin. Other pages keep `SAMEORIGIN`. HTTP is limited to
loopback development. A separately managed reverse proxy must preserve the frame
policy and permit the corresponding guest origin on the host. Pulsar continues to
use its own API and WebSocket endpoint. Query parameters cannot override them.

## Host another module in Pulsar

Pass trusted registrations to [PulsarWorkbench](../src/PulsarWorkbench.tsx) in
the standalone entry point. For example, given an already authorized workspace
manifest named `reports` with prefix `/reports` and screen path `overview`,

```tsx
<PulsarWorkbench modules={[{
  module: reports,
  origin: "https://reports.example.org",
  entry: "/reports/overview",
}]} />
```

The sidebar adds a Modules group. Each registered guest uses
`/modules/<id>` and receives the active theme and locale. Registration is
explicit and empty by default. An embedded Pulsar instance cannot nest guests.

## Add a native screen

Add the React page under `src/pages` and register it in
[workspace.json](../backend/app/workspace.json). The page key is its file path
relative to that folder without the extension. The router loads it lazily.
Use a section for a menu item or a parameterized route and `detailOnly` for
a resource detail. Add an icon in [navigation.ts](../src/components/shared/navigation.ts)
and enforce domain permissions in the page and API. Rebuild the frontend and
restart the API together so both use the same registry.

See the [Event Catalog](event-catalog.md) for the optional broker contract view.
