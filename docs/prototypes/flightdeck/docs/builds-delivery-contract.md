# Runway Builds and Delivery

## Implemented increment

The primary Runway workspace now models source selection, target planning, execution, immutable artifact publication, Verify acceptance, preview materialization, and release admission. These are interactive deterministic simulations in the existing static application. Build and preview histories, artifact metadata, and build-backed deployments persist in the browser when storage is available. There is no connected source host, real build runner, signed Verify service, remote Atlas delivery, or provisioned Durable Object backend in this increment.

The semantic model is intentionally executable without the UI. Domain checks cover cache applicability, dependency closure, immutable retries, exact evidence, persistence, handoff guards, and provider projections. The purpose is to settle product behavior and authority boundaries before connecting execution infrastructure.

## Product boundaries

| Product | Authority | Runway consumes |
| --- | --- | --- |
| ADLC | Intent and approved specification | Intent and specification references |
| Source / GitHub / GitLab | Repository identity, immutable source revisions, refs, accepted changes | Exact repository, revision, and path |
| Runway Builds | Build plans, attempts, execution, output manifests, artifact provenance | Build targets and versioned recipes |
| Verify | Verification requirements, execution evidence, subject-bound acceptance | A receipt for an exact artifact composition |
| Runway Delivery | Environment intent, release admission, deployment control, observed rollout and recovery | Verified immutable compositions |
| Atlas | Accepted service identity, ownership, catalog relationships and discovery | Read projections from Runway and the other authorities |

Runway may expose a Verify receipt as a foreign projection. It does not become the evidence authority by displaying that receipt. Atlas receives discovery records and links; build and deployment commands still enter the Runway control API. The present applications have independent fixture stores, and contextual references are not a live integration.

## Build identity and cache behavior

A repository is not the unit of a build. A selected system identifies a repository path and a set of build targets. Target dependencies are expanded before the plan is presented. Compiled Worker bundles, static bundles, function bundles, and container images are outputs; queues, databases, buckets, and other runtime resources belong to environment provisioning.

A build plan pins the repository, full source revision, monorepo root, requested targets, dependency-expanded targets, recipe revision, toolchain, configuration digest, dependency-lock digest, and relevant dependency identities. Cache reuse requires the same complete build-input identity. This prototype deliberately uses the full source revision, so unrelated changes can cause conservative misses. A production implementation may narrow the key to a validated input closure, but must prove that excluded inputs cannot affect the output.

Artifact identity and build-input identity have different purposes. The prototype computes real SHA-256 values over canonical synthetic records. It does not contain compiled binary payloads, and its artifact identifiers do not claim to hash an actual uploaded bundle. In production, artifact digests must hash the immutable published bytes or an explicitly defined content manifest, while the build-input key indexes reuse of those verified outputs. Provenance records both identities.

Retried builds create new attempts. The previous logs, failure, timing, and artifacts remain historical. A retry of the same broken source does not silently repair that source. Canceling an attempt stops its modeled execution; it cannot later publish a successful composition.

## Verify and release admission

The composition binds the system, repository root, immutable source revision, and a sorted target-to-artifact mapping. A Verify request evaluates that exact composition digest. Its receipt records the subject digest, artifact digest set, policy version, issuer, checks, and outcome.

Admission checks the referenced successful build, exact canonical composition, registry contents, and an actually retained passing receipt. A caller cannot make a forged manifest admissible by changing its displayed digest. A receipt for a different build, target set, source revision, or artifact set does not apply.

Environment selection is outside the compiled composition identity. Creating staging and production deployments from one verified manifest preserves its digest and artifact set. Each deployment has separate observation windows, exposure, health, controls, and history. If deployment configuration would change compiled output, that output requires another build and corresponding evidence. Runtime configuration and environment-policy applicability also need their own production admission checks; the prototype does not establish a production authorization boundary.

Preview materialization requires successful published outputs with an exact validated composition, but can begin before Verify acceptance or after a Verify rejection. Full-system preview and release handoff require every declared deployable target in this increment; partial builds remain usable as artifacts and can be completed by another build of the same revision. The prototype does not silently fill missing targets from a baseline.

A successful build receipt admits an artifact candidate. It does not establish that a new environment is ready or healthy. A preview provisions its own resources and dataset, then gathers independent environment verification. A new deployment starts from zero observed Green allocation toward a 10% request and qualifies its own rollout window before advancement. Recovery retains the candidate and original failed evidence.

## Read projection to Atlas

`BranchlineProvider.snapshot` combines Build, Artifact, ArtifactManifest, VerificationEvidence, Environment, Release, and Deployment records. Relationships show which build produced an artifact, which composition contains it, which environment materializes it, and which deployment uses a release. Desired and observed deployment state are separate fields.

The snapshot is complete only within its explicit project/system scope. Archived previews remain visible as archived records. The opaque snapshot cursor changes when projected observations change, and a repeated read of unchanged state has the same cursor. This cursor is an export identity, not a production durable event offset. The envelope marks independent controller watermarks and does not claim a globally atomic snapshot.

The local MCP explorer reads these same controllers. Its build tools are `builds_list`, `build_get`, `build_plan`, `build_artifact_get`, `release_manifest_get`, and `atlas_provider_snapshot`. It is an in-app contract inspector, not a registered remote MCP server.

## Native delivery integration boundary

The workspace also includes the independent native desired-state Delivery prototype, its exact downloadable system-manifest bytes, approval/apply state machine, adoption, drift and recovery. A build target artifact and a native system manifest are different records. This increment connects build compositions to previews and the release monitor. A future typed import must assemble those target payloads with retained resources, dependency contracts, dataset policy and native resource intent before they can be applied by the native planner. Existing native fixtures must not be relabeled as outputs of a new build, and their approval or ownership receipts cannot be reused for that new subject.

## Proposed Cloudflare and Effect implementation

The following is the implementation target, not code deployed by this increment. Cloudflare describes Durable Objects as named stateful compute with attached strongly consistent storage [1]. Workflows provide durable multistep execution and retry boundaries [2]. Sandboxes provide an isolated execution plane for build workloads [3]. Effect Layers compose service implementations and dependencies [4].

| Boundary | Durable owner | External work and projection |
| --- | --- | --- |
| Build target | `BuildTargetDO(tenant, targetId)` | Versioned target definitions and recipe references |
| Build attempt | `BuildRunDO(tenant, buildId)` | Authoritative plan, state machine, event journal and runner leases |
| Artifact | `ArtifactDO(tenant, digest)` | Publication, provenance, retention and quarantine metadata; bytes in R2 or the appropriate immutable registry |
| Release | `ReleaseDO(tenant, releaseId)` | Immutable composition and admission receipts |
| Environment | `EnvironmentDO(tenant, environmentId)` | Desired resources, generation, leases, dataset and materialization observations |
| Deployment | `DeploymentDO(tenant, deploymentId)` | Environment-bound release, staged exposure, observations and recovery |
| Provider installation | `ProviderInstallationDO(tenant, installationId)` | Cursor, retry budget, reconciliation and outbound projection status |

People, groups, services, and repository identities are referenced across their owning products. Runway should not create a second authoritative Person DO or Service DO merely because the UI displays them. List pages and search read materialized projections; they should not fan out to every entity DO to render a table. Large artifact bytes, logs, and history archives also do not belong in an entity's active in-memory state.

Effect services should define the ports: `SourceReader`, `TargetResolver`, `Runner`, `ArtifactStore`, `VerifyClient`, `DeploymentAdapter`, `EventJournal`, `ProjectionPublisher`, and `Clock`. Tests provide deterministic layers; production layers call the actual providers. Effect handles typed errors, cancellation, bounded concurrency, tracing, and resource scopes within an invocation. Durable state and resumable execution still belong to DO storage and explicit Workflows or alarm-driven state machines. An in-memory fiber is not durable execution.

Commands need an actor, tenant, idempotency key, expected entity generation, and validated payload. The owner commits its transition and an outbox event together, then external delivery runs with retry and deduplication. Runner leases carry fencing tokens; late completion after cancellation or supersession must be rejected. Worker or Workflow retries must not allocate duplicate runners, publish partial artifacts, create duplicate deployments, or re-execute unsafe external side effects.

Do not imply a cross-DO transaction. A BuildRun can prepare artifacts, observe their publication, and then seal a composition. A Release can check a pinned receipt and commit admission, while an Environment independently reconciles resources. Each owner reports its own observed completion. A successful command acknowledgment is not the same fact as a completed build, verified preview, or healthy deployment.

## Next backend increment

Implement the narrow source-to-artifact vertical slice behind the existing model interfaces: resolve one immutable source target, execute one isolated build, publish and verify one real output digest, persist the BuildRun state, and replay its projection after restart. Then connect actual Verify receipts and environment adapters. Preserve the UI and semantic checks while replacing deterministic layers with provider-backed layers. Multi-tenant authorization, real credential scopes, signatures, quotas, retention, and recovery testing must be implemented at those actual boundaries before this becomes an execution service.

## References

1. [Cloudflare Durable Objects](https://developers.cloudflare.com/durable-objects/)
2. [Cloudflare Workflows](https://developers.cloudflare.com/workflows/)
3. [Cloudflare Sandboxes](https://developers.cloudflare.com/sandbox/)
4. [Effect Layers](https://effect.website/docs/requirements-management/layers/)

## Flight manifest refinement — December 10, 2026

The [flight-manifest plan](2026-12-10-runway-flight-manifests.md) refines the current composition into individual package bundles, owning Worker deployment units and environment-specific binding snapshots. The new inspector is `/manifest.html`. Alchemy is the selected Cloudflare resource executor for this path; the [native secret plan](2026-12-10-runway-cloudflare-secrets.md) keeps values outside artifacts and treats Secrets Store references as mutable slots. Historical digest-covered records and clearance schemas are unchanged. Live manifest publication, executor dispatch and provider qualification remain separate milestones.
