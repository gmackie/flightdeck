# Runway multi-registry publishing

**December 10, 2026 — proposed v2 plan domain and tests, NOT deployed publisher adapters.**

Runway owns one governed, auditable publishing system for mobile stores, language packages, OCI images and private registries. Create owns package identity and owners; Source pins revisions; Verify qualifies immutable artifacts; OpenApproval supplies routine automatic decisions or exceptional human decisions plus one-use claims; Runway schedules, publishes, observes and reconciles.

## First-class registry adapters

| Family | Registry targets | Artifact and readback |
| --- | --- | --- |
| OCI images | Docker Hub, GHCR, GitLab OCI, AWS ECR, Google Artifact Registry, Azure ACR, Quay, Harbor, Artifactory, private OCI | OCI manifest or multiarchitecture index; fetch exact digest and optional tag mapping |
| Helm | The same OCI registries | Helm chart OCI artifact and exact content digest |
| Python | PyPI, TestPyPI, private Python, Artifactory | Complete wheel matrix plus sdist; validate published distribution checksums |
| Rust | crates.io, private Cargo, Artifactory | .crate, exact package/version/index checksum |
| JVM | Maven Central, GitHub Packages Maven, Artifactory, private Maven | POM, jars, signatures and Maven bundle; observe validation then publication |
| .NET | NuGet.org, Azure Artifacts, GitHub Packages NuGet, Artifactory, private NuGet | .nupkg and optional .snupkg; verify package identity/version and retrieval |
| Ruby | RubyGems, Artifactory, private RubyGems | .gem and checksum readback |
| Private npm-compatible | GitHub Packages npm, GitLab npm, Artifactory, private npm | Verified package tarball and scoped version |
| Unity UPM | Private UPM/npm-compatible, Artifactory | Scoped package tarball with Unity metadata; source-tag distribution uses Source separately |

Public npmjs trusted publishing remains supported through the existing distinct npm Flight Plan leg.

**Go modules are different:** most public Go modules publish by signed/authorized VCS tag, observed by a Go module proxy, rather than by pushing bytes to a central publish endpoint. Build a Source tag and proxy-verification recipe; do not invent a generic Go upload API. Unity packages consumed directly from Git should likewise use an immutable Source tag, not an invented registry endpoint.

## Shared versioned Flight Plan semantics

The new registry-flight-v2 module contributes three first-class leg kinds to the existing v2 DAG:

- **registry-pack:** resource-budgeted (OS, CPU, memory, scratch, toolchain) builder from immutable Source/configuration/recipe; produces one complete artifact set. A Python release may include many wheel files and an sdist; NuGet may include symbols.
- **registry-test:** consumes the entire exact package set, validates installation/integrity and emits evidence. Verify owns the downstream policy verdict.
- **registry-publish:** references a workspace-owned, immutable Runway registry connection, provider/family, package identity/version, all artifact keys, the correct Verify leg, publishing identity, and fenced environment.

Each destination has an independent operation ID, approval, provider receipt and readback state. Multiple registries can publish one content-addressed release in parallel; this is not a cross-registry atomic transaction.

The contract deliberately rejects mismatched registry/artifact families, incomplete sets, duplicate release writers, arbitrary endpoint URLs, unexpected credential fields, untested bytes and unapproved signers. Registry connections must resolve server-side through a trusted Runway catalog, including exact egress host, TLS policy, workspace, namespace, credentials and permitted operations. No agent-authored URL becomes a privileged publish endpoint.

## Authentication per provider

| Providers | Initial qualifying mode |
| --- | --- |
| PyPI and TestPyPI | Registered hosted GitHub/GitLab OIDC trusted-publisher workflow with pinned workflow digest |
| NuGet.org | Registered hosted GitHub/GitLab OIDC publishing with short-lived exchange |
| Cargo, Maven Central, RubyGems | Credential broker for a scoped publisher token; no blanket OIDC claim |
| ECR, GAR, ACR | Federated AWS, GCP, Azure identity, respectively; short scoped grants |
| GHCR, GitLab OCI, GitHub Packages | Matching CI workload identity where provider supports it |
| Docker Hub, Quay, private Harbor/Artifactory | Approved short-lived credential-broker grant |
| Unity UPM/private npm | Verified npm-compatible scoped registry identity, broker/federation according to actual provider |

Credential strings never enter the Flight Plan, generic build logs or MCP output. A reference to the broker is not proof that a token exists: the trusted adapter must qualify its current grant at dispatch.

## OCI tag safety

OCI blobs/manifests are content-addressed; tags are mutable pointers. A tag promotion must declare either an expected *absent* tag or the exact previous digest. Runway obtains a single-writer fence, reads the remote tag and validates its required precondition before publishing. OCI Distribution does not guarantee universal atomic tag compare-and-swap across unrelated external writers: if the provider cannot enforce the required safety property, hold the action or require an exclusive release process. An internal Runway lock alone is not a remote CAS guarantee.

SBOM, provenance and signatures are separate digest-bearing artifacts/referrers. Verify checks evidence of real signatures and registry visibility, never simply a requested or queued state.

## Release gate and observed completion

The existing release automation domain now accepts a registry destination. Its exact subject includes the connection revision, provider, artifact bundle digest, target package/version, authentication reference, tag precondition, current Verify policy and environment epoch. An OpenApproval *ready* result alone cannot publish; only a matching one-use claimed operation allows trusted executor dispatch.

Registry provider readback must independently verify the complete published artifact-set digest equal to the reviewed bundle digest. Build/upload success is not equivalent to remotely available bytes. For Maven Central distinguish VALIDATING, VALIDATED, PUBLISHING and PUBLISHED; for Python/Cargo/NuGet observe index/metadata availability and content hashes; for OCI verify registry manifest digest and tag separately.

No publish action repeats after uncertain network results. Read back the original provider operation, keep approval claim/target locks, reconcile partial publications and avoid overwriting immutable versions. A tag rollback does not erase bytes already downloaded.

## Planned product surfaces

Registry Connections (capabilities, actual credential readiness, egress, owners); Packages (package/version/artifact set and linked Create/Atlas owners); Publishing (per-destination Flight Plan legs and status); Verification (Verify and OpenApproval evidence); Audit (provider operations, tag changes, retention); Telemetry (Dataflare costs, latency, cache and error rate). All web/mobile/MCP share one authority.

Proposed OAuth MCP tool families: registry connections list/get/validate, package list/get, plan-publish, publish/promote/reconcile, artifact verification, status/events/subscriptions and asynchronous Tasks. Names are proposals, not live tools.

## Implementation and cutover

1. Land versioned pack/test/publish model and anti-downgrade/credential safety tests.
2. Implement registry connection catalog, verified secret broker, egress restrictions, adapter capability contract and ownership in Create/Atlas.
3. Qualify OCI push/pull/readback first (GHCR plus private Harbor); add ECR/GAR/ACR/Quay/Docker Hub federation or broker identities.
4. Qualify PyPI/TestPyPI and NuGet hosted OIDC; Cargo token provider, Maven Central Publisher API, RubyGems and private Maven/npm/UPM adapters.
5. Integrate v2 multi-artifact persistence and native fleet scheduling, Verify/OpenApproval one-use claims, asynchronous provider observations and exact role/tenant authorization into the real Runway executor.
6. Dogfood with isolated, non-production registries and failed/uncertain upload tests, then enable scoped automatic publishing under explicit policy. Nothing in this design authorizes a production release or retires Preflight.

## Protocol references

- OCI Distribution: https://github.com/opencontainers/distribution-spec/blob/main/spec.md
- GHCR: https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry
- Helm OCI: https://helm.sh/docs/topics/registries/
- PyPI trusted publishing: https://docs.pypi.org/trusted-publishers/
- Cargo registry/auth: https://doc.rust-lang.org/cargo/reference/registries.html
- Maven Central Portal Publisher API: https://central.sonatype.org/publish/publish-portal-api/
- NuGet trusted publishing: https://learn.microsoft.com/en-us/nuget/nuget-org/trusted-publishing
- Go modules: https://go.dev/ref/mod
