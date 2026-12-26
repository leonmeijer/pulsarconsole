# Event Catalog

The catalog can map KEDA ScaledObjects to a route ID and a required subscription. Search by scaler name to see which backlog drives it. A configured initial subscription records provisioning intent. It does not imply a consumer is connected.

Mount one tenant's catalog per deployment. For catalogs with a `tenant` field, set `EVENT_CATALOG_ENVIRONMENT` to the exact `environment` value. On Kubernetes, use the Downward API field `metadata.namespace`. The API rejects a missing or different namespace even if two brokers use the same local service URL. Legacy catalogs without a tenant keep the URL check and also enforce the environment when configured.

Mount a generated JSON catalog read-only on the API container and set `EVENT_CATALOG_PATH` to its absolute path. Global administrators can open **Event Catalog** to compare declared producers and subscriptions with measurements from the active broker. The catalog is optional. No broker credentials or message bodies belong in it.

The document identifies the environment with `environment` and the broker with `adminUrl`. The latter must match the active admin endpoint. Supply a `version`, a 64-character lowercase hexadecimal `digest` for the pinned contract set, `preview` set to false, a `topics` array and a `schemas` object keyed by schema ID. Each route needs an `id`, a fully qualified persistent `topic`, an `owner`, a list of `producers` and a list of `subscriptions`. Each subscription has a `name`, a `module` and a Boolean `required` flag. Optional fields include a route's `review` note and `schemaId`, and each subscription's `deadLetterTopic`.

For topics without a broker-managed schema or saved Console schema, **Send Message** uses the catalog JSON Schema for completion and validation. Changes to a managed schema belong in the contract source. If an explicitly configured file cannot be read, fix the mount or restore its previous version before publishing.

Set `GITLAB_URL` to an HTTPS GitLab instance and `EVENT_CATALOG_PROJECT` to a group/project path to enable **Propose change in GitLab**. This link opens the editor for `routes.yaml` on main. The signed-in developer reviews the changes and creates a merge request in GitLab.

A waiting subscription had a backlog and no connected consumer at sampling time. A scaled-down worker can produce this state. Missing and stale observations are reported separately. The catalog never clears subscriptions, applies permissions or provisions topics.

Catalogs can include broker inventory alongside contracts. **Observed** means a topic was listed by the broker. **Bootstrap** identifies topics declared for initialization. **Recovery** covers registered or derived dead-letter targets, which may not have received a message. The inventory timestamp is separate from the latest measurements. Durable, temporary and historical observations do not make a subscription mandatory. Quarantined names are shown escaped without a link or action.
