# Verify collection for the build platform

`capture.mjs` runs the existing runtime, runner and gateway contract tests once, emits Node's console and JUnit reporters, measures wall time, and normalizes the report locally using the pinned Verify CI collector. A separate trusted GitHub job can submit that same report through GitHub OIDC. Tests and pull-request jobs do not receive OIDC permissions or credentials.

This is test-health reporting. A server receipt with `status:accepted` confirms ingestion of that report. It does not attest that Bazel ran, qualify a Container, approve a source candidate, satisfy an Engineering Codex policy, or grant deployment authority. Those evidence and admission boundaries remain separate.

## Pinned collector

| Field             | Value                                                                                 |
| ----------------- | ------------------------------------------------------------------------------------- |
| Collector version | `0.3.1`                                                                               |
| Download          | `https://verify-core.gmac.workers.dev/downloads/verify-ci-0.3.1-c988e65c09bd1edb.mjs` |
| SHA-256           | `c988e65c09bd1edb7bd4ad89d8044d7d86d9a7729aca345fdb5cb4705d207bf5`                    |
| Workspace         | `gmackie`                                                                             |
| Repository        | `gmackie/flightdeck`                                                                  |
| Scope             | `build-runtime`                                                                       |
| OIDC audience     | `https://verify-core.gmac.workers.dev/workspaces/gmackie`                             |

The collector file is checked before importing or executing it. No package install or automatic collector upgrade is involved. Its inspected CLI supports `collect` without network access and `send` with GitHub OIDC. OIDC is restricted to `push` and `workflow_dispatch`; pull-request events cannot use this upload lane.

## Files and workflow changes

`config.json` uses the collector's actual version-1 configuration schema. Unknown configuration fields are rejected by that collector. Numeric GitHub repository/owner IDs belong in the server enrollment, not this file.

The active workflow is [`.github/workflows/builds.yml`](../../.github/workflows/builds.yml). It preserves the existing `build-contracts` job and adds a separate `verify-report` job. Its collection path:

1. Add pushes to `codex/bazel-execution-foundation-20261207` and `workflow_dispatch` to the existing triggers.
2. Keep `build-contracts` at `contents:read`. Download/check the collector, record the verification start, run syntax checks, then invoke `capture.mjs`.
3. Preserve the JUnit, capture metadata, and normalized report as a seven-day GitHub artifact even when tests fail. A missing or malformed report cannot become a successful observation.
4. Grant `id-token:write` only to `verify-report`, gated to the exact repository, qualification branch, and trusted event types. Download this same run/attempt's artifact and call the collector's `send` command.
5. Retain the actual accepted/duplicate receipt or a credential-free pending spool. Upload errors fail the reporting job; they do not rewrite the original test result.

The reporting job preserves the original test-job run identity. It never rewrites a report to look as though the uploader executed the tests. Server enrollment/readback must confirm same-run, same-attempt, same-workflow upload with that identity. The first hosted run is the qualification of this integration, not the local smoke capture.

Main-branch pushes still run and retain observations, but the upload condition authorizes only the explicitly selected qualification branch. Expanding the upload condition requires a matching server trust configuration. Pull-request reports remain local GitHub artifacts.

## Exact server enrollment

The trusted operator configured the existing Verify enrollment interface with the real repository and scope before CI qualification. At configuration handoff it was waiting for its first report. The following trust identities describe that integration; they are not an alternative enrollment API.

| Trust field                 | Exact value                                                                                            |
| --------------------------- | ------------------------------------------------------------------------------------------------------ |
| Verify workspace            | `gmackie`                                                                                              |
| Verify repository and scope | `gmackie/flightdeck`, `build-runtime`                                                                  |
| GitHub repository           | `gmackie/flightdeck`                                                                                   |
| Numeric repository ID       | `1436571793`                                                                                           |
| Numeric owner ID            | `1984758`                                                                                              |
| Workflow path               | `.github/workflows/builds.yml`                                                                         |
| Allowed ref                 | `refs/heads/codex/bazel-execution-foundation-20261207`                                                 |
| Workflow reference          | `gmackie/flightdeck/.github/workflows/builds.yml@refs/heads/codex/bazel-execution-foundation-20261207` |
| Trusted event types         | `push`, `workflow_dispatch`                                                                            |
| OIDC audience               | `https://verify-core.gmac.workers.dev/workspaces/gmackie`                                              |

These files do not create credentials or enroll repositories themselves. Enrollment was performed separately through the authorized Verify interface; actual report acceptance still requires a matching server receipt. The workflow source and branch are mutable customer-controlled inputs; accepting a report from them is not a build-platform attestation.

## Measurements and failure behavior

The full scope is the `.test.mjs` files directly inside `build-runtime/test`, `build-runtime/runner/test`, and `worker/tests`. Node runs those file-level tests with concurrency two; that value is also recorded in the cohort. Adding another test directory requires an explicit inventory-contract revision or scope decision. Test counts come from parsed case identities, not a hardcoded count. Unknown queue, setup, runner time, attempts and retries stay null.

`testSeconds` measures the actual child process wall time, including Node startup and teardown. `verifySeconds` begins at the workflow's `VERIFY_STARTED_AT`, immediately before syntax checks, and ends when the test child exits. Checkout, Node setup, collector download, queue time and report upload are outside that verification interval. Per-case JUnit durations are never summed into wall time. The test command has a 300-second deadline and bounded process-group termination; the current Verify verification budget remains 600 seconds.

Node is pinned to `24.22.3` for CI so the reported cohort matches the actual reporter. GitHub capture resolves the real clean checkout through the pinned collector and requires it to match `GITHUB_SHA`. Local capture requires an explicit `local-advisory:` identity and records a separate local runner cohort. It cannot masquerade as GitHub execution.

Test failure remains a failing process exit even if collection succeeds. Signal/timeout outcomes remain cancelled/timed out and incomplete. Parser or collection failure after a successful test command exits 2; absence of evidence never becomes healthy. Capture files use fresh output names; existing outputs are rejected so a previous run cannot silently satisfy a new one.

The current collector default emits counts and a case-manifest digest. The GitHub artifact retains the local JUnit and capture metadata for diagnosis. Raw logs and private source are not included in the uploaded Verify report by this helper.

## Local qualification

After obtaining the pinned collector through an approved download, run:

```sh
node build-runtime/verify/capture.mjs \
  --collector /absolute/path/verify-ci.mjs \
  --output /absolute/path/fresh-observation \
  --local-revision local-advisory:explicit-worktree-snapshot
```

This executes tests and produces credential-free local files. It makes no network request to Verify. The capture record starts with `accepted:false` and `executionAttestation:false`. Actual GitHub OIDC acceptance is established only by the deployed reporting job and server receipt.

Primary protocol references: [Node test reporters](https://nodejs.org/docs/v24.22.3/api/test.html#test-reporters), [GitHub OIDC](https://docs.github.com/en/actions/how-tos/secure-your-work/security-harden-deployments/oidc-in-cloud-providers), and the pinned collector URL above. The collector's own inspected code and `--help` are the exact CLI/configuration contract used here.
