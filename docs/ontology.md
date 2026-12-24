# Pulsar Console ontology

Console 2.2 bundles version 1.0.0 of the Apache Pulsar domain module and version 1.0.0 of its Console profile. The API uses the graphs below to read measurements, compute rollups and expose a non-secret projection of explicit grants. Pulsar remains the authority for messages, topology and live broker state.

## Explore the current graph

Open **Workspace → Knowledge Graph** at `/knowledge-graph`. **Topology** combines the latest published topic, subscription and broker snapshots for the active environment. The observation time in the header belongs to the topic snapshot. Select a node, follow a relationship in its details, or search for a name, type or measurement. Use **Open topic** to inspect live Pulsar information. **Access** shows the environment's explicit role assignments and permission scopes. User labels are abbreviated IDs.

The UI polls `GET /api/v1/knowledge-graph?view=topology` or `view=access` every 30 seconds. Both views require a global administrator because they span every Pulsar tenant. The API accepts no SPARQL input. It reads a maximum of 50,000 triples per request and flags partial results. The diagram shows a neighbourhood for larger graphs. Search covers all returned resources.

## Model and release

- ADR-077 makes LinkML the source of truth. [pulsar.yaml](../backend/app/ontology/pulsar.yaml) declares the domain classes, slots and bilingual annotations. [console.yaml](../backend/app/ontology/console.yaml) selects the classes, required fields and link checks for this application.
- ADR-121 and ADR-282 govern IRIs and tenant slugs. The installation tenant is independent of every Apache Pulsar tenant observed inside it. The deployment owns one slug and one CE instance per trust boundary. Set `INDENTIA_TENANT_SLUG` explicitly for a registered tenant. Standalone installations default to `INDENTIADB_NAMESPACE` if it is a valid slug. Reserved, malformed and UUID-shaped slugs fail startup. Configure `IRI_BASE` before first use for a non-default realm. Keep both values stable during upgrades, migrations and restores.
- The module layout follows the proposed ADR-245. The L3 profile imports the pinned L2 version. There is no dependency on an invented L1 release. External OWL, RDFS, XSD and SHACL terms use their original identifiers. The messaging, identity and governance namespaces carry Pulsar-specific terms. An Apache Pulsar tenant has its own class, distinct from an Indentia tenant.
- The [offline compiler](../backend/app/ontology/compiler.py) supports the LinkML subset used here. It produces [pulsar.ttl](../backend/app/ontology/pulsar.ttl), [console.ttl](../backend/app/ontology/console.ttl), [shapes.ttl](../backend/app/ontology/shapes.ttl) and the [lockfile](../backend/app/ontology/ontology.lock.json). The lock pins the import closure, layers, SHA-256 digests and term IRIs. The loader makes no remote imports. It rejects unknown terms, unpinned imports, digest mismatches and conflicting definitions on managed subjects. Unrelated shared subjects are preserved.
- ADR-081 designates pySHACL as the reference engine. T checks cover class and property annotations, domains and ranges in tests. I checks enforce required values, cardinalities and RDF types before writing. B checks validate links within a snapshot. All three profiles are declared in the shapes. The CE application checks a candidate in memory before publication. This does not provide a database-wide write gate for other SPARQL clients. No platform GovernedCommit, Loom classification, central ontology registration or automated inference is assumed. The profile does not use class IRIs as risk classifications (ADR-222).

Rebuild and check the artifacts from the backend directory with the development dependencies installed.

```bash
bws run -- uv run --locked --extra dev python -m app.ontology.compiler
bws run -- uv run --locked --extra dev pytest tests/unit/test_ontology.py
```

Run integration tests only with a disposable CE endpoint in `TEST_INDENTIADB_URL`. Each test uses a fresh slug. Use a fresh CE instance for a changed release. Changing a published artifact in place under the same version is unsupported. Breaking changes require a new major version, a migration plan, a dual-read period and steward review.

## Named graphs

The default instance base is `https://id.indentia.ai/`. The two shared graphs always use that authority. Paths below are relative to the applicable base.

| Path | Contents |
| --- | --- |
| `sources/_/ontology` | L2/L3 OWL definitions and versioned imports |
| `sources/_/reference` | Named SHACL shapes, release lock, version and artifact digests |
| `sources/{slug}/pulsar-console/access` | Environments, pseudonymous users, explicit role assignments, grants and scopes |
| `sources/{slug}/pulsar-console/measurements` | Series and published batches, time in epoch microseconds, count, encoding and the snapshot graph via `rdfs:seeAlso` |
| `sources/{slug}/pulsar-console/batch/{uuid}` | Immutable topology and typed observations for one collection |

The private v2 control, job and audit graphs retain their original encoding, including JSON literals. They may contain sensitive data. Grant changes share the conditional update and revision of the private control graph. The projection omits user claims, tokens, session details and connection credentials. Resource scopes carry the resource level and any pattern. They do not enumerate all matched resources. Effective access still depends on the authorization service, including administrator rules. Graph names alone provide no access protection. Keep the entire SPARQL endpoint private.

Each topic poll captures persistent topics within the collector's existing scope. Cluster-to-tenant links reflect allowed clusters. Broker-to-topic links require a successful lookup. Schema metadata includes the reported type and optional version. The collector omits schema payloads and client addresses. Named producers and consumers reflect what the stats response included. Missing metadata, a deadline or an absent schema can leave links unknown. Never infer absence or permission denial from a missing link.

## Query published data

Submit these queries to the private CE SPARQL endpoint. Substitute the installation slug for `pc-compare`. The catalog limits the query to published graphs. Pick a specific series for a single environment when comparing historical results.

```sparql
PREFIX imsg: <https://id.indentia.ai/messaging/>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
SELECT ?topic ?rate ?at WHERE {
  GRAPH <https://id.indentia.ai/sources/pc-compare/pulsar-console/measurements> {
    ?series imsg:pulsarBatch ?batch .
    ?batch rdfs:seeAlso ?g .
  }
  GRAPH ?g {
    ?resource imsg:pulsarHasSample ?sample .
    ?sample a imsg:PulsarTopicStats .
    ?sample imsg:pulsarTopic ?topic .
    ?sample imsg:pulsarMsgRateIn ?rate .
    ?sample imsg:pulsarCollectedAt ?at .
    FILTER (?rate >= 0)
  }
} ORDER BY DESC(?at) LIMIT 10
```

```sparql
PREFIX iid: <https://id.indentia.ai/identity/>
PREFIX igov: <https://id.indentia.ai/governance/>
SELECT ?user ?role ?action ?level WHERE {
  GRAPH <https://id.indentia.ai/sources/pc-compare/pulsar-console/access> {
    ?user iid:pulsarHasRole ?role .
    ?role igov:pulsarGrantsPermission ?grant .
    ?grant igov:pulsarAction ?action .
    ?grant igov:pulsarAppliesTo ?scope .
    ?scope igov:pulsarResourceLevel ?level .
  }
} LIMIT 20
```

## Upgrade from v2.0 or v2.1

1. Stop all writers. Drain v2.0 as described in the [storage guide](indentiadb.md). Shut CE down cleanly, back up the entire volume and verify a restore to an isolated instance. Start only CE again. Preserve the existing namespace and BWS keys.
2. Start a single 2.2 API for normal use, or perform the offline conversion below before starting it. Startup loads the release and rebuilds the access projection. Existing JSON snapshots remain readable when a series has no typed batch. New polls write typed batches. History conversion is opt-in.
3. For conversion, keep every API and worker stopped. With the same settings as the deployment, run the following command from the 2.2 backend directory.

```bash
bws run -- uv run --locked python -m app.ontology.migrate
```

The converter processes the newest remaining legacy batch first. It checks the original count and environment, stages a new graph, reads back every typed value and compares the full models by ID. One conditional SPARQL update publishes that batch and retires its legacy graph. An interrupted migration can be resumed. Unpublished staging graphs are invisible to catalog readers. A legacy batch for a deleted environment requires operator review. Historical rows cannot reconstruct absent broker, schema or client information.

4. Verify counts, most recent measurements, access assignments and readiness before admitting traffic. For rollback, stop writers and restore the old volume with the matching application and configuration. Old versions do not read typed history.
