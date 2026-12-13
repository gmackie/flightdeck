# Trusted executor protocol v1

The execution service is an independent authority for actual provider I/O. Runway owns delivery intent, clearance, durable attempt state and orchestration. The executor owns source/build/deploy/observation adapters, provider credentials, their idempotency/readback logic, and immutable result receipts.

The service is reachable only through a deployment-controlled `EXECUTOR` Cloudflare service binding. Requests use the internal URL origin `https://flightdeck-executor.internal`; an executor must not use arbitrary caller URLs or caller-supplied provider credentials. Before admitting execution, Runway checks `EXECUTOR_ADAPTERS`, an array of `{ id, revision, kinds }` entries. Revision values must identify immutable deployed adapter behavior, not a floating tag that can silently change.

## Required endpoints

| Method/path                                                                   | Response                                                                            |
| ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `GET /v1/workspaces/:workspaceId/environments/:environmentId`                 | `{ id, epoch }` for authoritative current target state                              |
| `POST /v1/operations`                                                         | `{ operationId, status: "running" }` or terminal `{ operationId, status, receipt }` |
| `GET /v1/workspaces/:workspaceId/operations/:operationId`                     | Readback of that same operation; same response shape as POST                        |
| `GET /v1/workspaces/:workspaceId/operations/:operationId/receipts/:receiptId` | The immutable `OperationReceipt` itself                                             |

POST body:

```ts
type Execute = {
  schemaVersion: 1;
  operationId: string;
  workspaceId: string;
  subjectDigest: string;
  subject: ClearanceSubject;
  approvalClaim: OpenApprovalExecutionClaim & {
    schema: "runway.openapproval-execution/v1";
    requestId: string;
    decisionId: string;
  };
};
```

`ClearanceSubject` and `OperationReceipt` are defined in `packages/delivery/src/types.ts`. Validate the full shape, recompute the canonical digest, and enforce workspace identity, adapter registry, immutable artifact/source/recipe/configuration references and target ownership. The operation ID is the provider idempotency identity. The executor must durably record the request before starting I/O and reject the same ID with different inputs.

## Private Bazel build service

For a `build` leg with adapter ID `bazel-build`, bind `BAZEL_EXECUTOR` exclusively to the [build runtime](../../../build-runtime/README.md) named `FlightdeckExecutor` entrypoint. Register the same adapter ID, exact commit SHA or SHA-256 revision and build kind in both registries. The build starts from an immutable candidate with a numeric Kanbanger specification revision and requires a null artifact and environment. The deployment executor continues to own environment operations.

Runway verifies the subject and operation ID, consumes the OpenApproval claim, checks the accepted specification and re-reads the current claim before sending the five build fields. The claim stays in Runway. The private binding is the trust boundary. Polling and receipt reconciliation use that same binding, even when new submissions are disabled. A missing binding never redirects build work to the deployment executor. A configured binding alone does not indicate runner availability.

## Private deployment service

[FLIG-55](https://tasks.gmac.io/gmacko/issue/FLIG-55) implements the deploy leg in `src/executor.ts`. The independent `wrangler.executor.jsonc` has no public routes, workers.dev address, preview URL, provider credentials or enabled targets. `npm run build` dry-builds both Workers and keeps the executor outside the delivery package. `npm run test:worker` exercises the executor in workerd with SQLite, a private test provider and a clearance fixture. The controller uses its existing `EXECUTOR` binding. Keep that binding exclusive to the trusted controller.

Provision the executor separately with these reviewed inputs.

- Supply `DEPLOY_TARGETS` as a JSON array matching `src/executor-admission.ts`. Each row contains a canonical physical `targetId`, full published `plan`, deployment `legId`, `systemId`, `repositoryId`, `configurationDigest`, `buildRecipeDigest`, `reader` with Nathan issuer and subject, and `policy` with OpenApproval ID, revision and digest. Use a commit SHA or SHA-256 digest for the adapter revision. One row owns one workspace/environment pair and one unique provider target. Configure a separate row for each deploy leg.
- Bind `OPEN_APPROVAL_CLEARANCE` to the private `RunwayClearanceBridge` and install `OPEN_APPROVAL_RUNWAY_BRIDGE_TOKEN` as a secret. Register the reader principal with current clearance read access. The executor re-reads the authority before first submission. A submitted claim alone grants no access.
- Bind `DEPLOY_PROVIDER` to the qualified private deployment adapter. Only that adapter may hold provider credentials. Require a canonical target registry, atomic epoch checks and one idempotency store spanning all writers for each physical target. The adapter must validate the sealed Runway manifest, actual bytes, source, recipe and configuration, enforce claim expiry and own the physical provider readback.
- Preserve the SQLite `JOURNAL` namespace and singleton name across releases. The journal records immutable inputs and locks the target before sending POST. A crash between journal commit and provider acknowledgment requires readback by operation ID. Missing provider evidence keeps the lock. For recovery, stop new admissions and reconcile in-flight operations with the existing journal and adapter before changing registrations or rolling back code. Never reset the journal.

### Physical provider port

The executor only calls the fixed private origin `https://runway-deploy-provider.internal`. The provider must independently enforce the workspace, environment, target and admitted epoch at mutation time. Every endpoint returns HTTP 200 with the exact JSON shape below on success. Other responses require reconciliation.

| Method and path                                     | Contract                                                                                                                                                                            |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /v1/targets/:targetId`                         | Return `{ targetId, workspaceId, environmentId, epoch }` from authoritative provider state.                                                                                         |
| `POST /v1/targets/:targetId/operations`             | Accept `{ targetId, ...execute }` with `Idempotency-Key` equal to the operation ID. Compare-and-set the admitted epoch and advance it by one after a successful applied deployment. |
| `GET /v1/targets/:targetId/operations/:operationId` | Return the same job and its observed outcome. Never start work on GET.                                                                                                              |

Both operation responses contain `{ targetId, workspaceId, operationId, subjectDigest, status }` and exactly one `receipt` for terminal or uncertain outcomes. Supply the admitted artifact and epoch even on failure. A more certain observation retains the external job reference and uses a new receipt ID. The executor independently reads the target epoch before accepting success or a failure without effects. A failed deployment with effects remains fenced. Cloudflare promotion also requires the version and health evidence in [production promotion](production-promotion.md).

The physical mutation adapter, authorized installation, live service bindings, verified staging deployment and approval for production remain release prerequisites. This executor accepts deploy operations only. Source acquisition, builds, observation, recovery and other leg kinds require their own qualified adapters.

## Target fencing

`subject.environment.epoch` is the exact observed target version under which clearance was granted. The executor must compare-and-set that version at the mutation boundary. A read followed by an unguarded provider write is insufficient. If the provider has no conditional mutation primitive, serialize its writes under an authoritative target coordinator with sole credentialed ownership and perform readback before releasing it. All control planes touching the same physical target must use the same authority. Workspace IDs must not be allowed to create separate locks for one shared physical target.

The executor returns the **admitted** epoch in the operation receipt; the environment-read endpoint returns the new current epoch after a successful transition. A future deployment binds that new epoch. A changed target invalidates old clearance. Preview legs follow the same ownership rule.

## Receipt integrity

A receipt includes the exact operation/run/leg/attempt/workspace, admitted subject digest and adapter revision, observed timestamp, immutable artifact if applicable, admitted environment epoch, external provider reference, concise observed details, outcome and effect classification. Its `digest` is SHA-256 over the canonical JSON receipt body excluding the `digest` field.

All timestamps are integer epoch milliseconds. An external reference identifies a real provider/job record; it is not a generated display label standing in for an execution. Retain immutable receipts even when a later readback adds a more certain result. Never modify a receipt under an existing receipt ID.

| Status/effects                     | Meaning                                                                                                                                    |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `succeeded` / `applied` or `none`  | Actual completion was observed; a build requires its registered artifact, and release/deploy/publish must name the exact admitted artifact |
| `failed` / `none`                  | Failure is known and no external effect occurred; a new attempt may be allowed by the plan                                                 |
| `failed` / `applied`               | Failure with known external effects; target remains fenced for explicit recovery                                                           |
| `unknown` / `unknown` or `applied` | Outcome or completeness is not established; reconcile the same operation before any retry                                                  |

An HTTP timeout or network disconnect is not a failed/no-effect result. An executor crash after provider submission must read back by the existing operation identity. If provider state is genuinely unknowable, report unknown. A generic retry must never create a second build/deployment as a substitute for readback.

Runway persists an execution claim before sending POST. If its request is interrupted, it records an explicitly labeled **bridge observation** with unknown outcome and retains the target lock. That observation does not assert a provider execution result. Subsequent alarms use GET, and an authoritative provider receipt can resolve the unknown state. If execution admission closes before the claim, the bridge may record that no request was sent.

## Cancellation, isolation and recovery

Runway cancellation prevents unclaimed operations from starting. Claimed operations remain tracked; there is no generic provider-cancel RPC in this version. An executor may implement cancellable jobs internally but must still produce an actual final receipt and report any effects already applied.

Build adapters must execute untrusted repository code in an appropriately isolated environment, pin source and toolchain/build-recipe inputs, keep provider credentials outside arbitrary build processes, and register immutable artifact manifests. Deploy adapters consume registered immutable artifacts; rebuilding for an environment creates a new artifact requiring new evidence. Observation adapters report actual bounded health windows, not inferred health from a deployment's success.

The v1 controller intentionally does not provide a universal rollback or compensation API. A future recovery leg needs a fresh exact binding to the actual failed operation and affected target state, policy/approval inputs, a separate idempotent recovery operation, and observed recovery receipts. Do not bypass the environment lock by direct database edits or by reporting `effects: none` after compensating a prior effect.

## Event sink

The optional `EVENTS` binding receives `POST https://flightdeck-events.internal/v1/events` with `{ producer: "flightdeck", event }` and `Idempotency-Key: event.id`. Only a successful HTTP response acknowledges the outbox row. The consumer must persist deduplication before acknowledging and must preserve workspace/producer authority. Acknowledge does not delete the durable event history.
