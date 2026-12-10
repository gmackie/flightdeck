# Runway / Source / Verify handoff

**Status:** a pinned, read-only cross-product conformance check is implemented; the production service-to-service path is not connected. Checked on December 10, 2026 against Verify's draft integration branch. Source and Runway's capability status must be consulted again during deployment.

## Authority chain

```mermaid
flowchart LR
  S["Source: exact commit, tree, manifest and bytes"] --> R["Runway: immutable recipe and action execution"]
  R --> E["Verify: registered evidence and current verdict"]
  E --> O["OpenApproval: purpose-specific decision and permit"]
  O --> L["Runway: leg clearance, target CAS and execution"]
  E --> P["Source: guarded publication"]
  O --> P
```

Source controls source identity and protected branch publication. Runway's shared action service owns physical build/test execution, output artifacts, deployment legs and target-state fencing. Verify owns obligations, evidence applicability and verdicts. OpenApproval/Gatekeeper own current policy authorization, independent from the correctness verdict.

A **Runway build plan is not a passing test**. The request digest is a fingerprint of requested inputs, not the resolved executable specification or the produced artifact. A matching Source acquisition plan does not establish that Runway read or verified the bytes. A passing Codex review or CI output cannot invent the required registered Verify producer receipt. An MCP event only requests reconciliation.

## Existing tests and this increment

`apps/delivery/scripts/check-verify-contract.mjs` is a **one-off conformance check**, run with two neighboring checkouts:

```sh
node --experimental-transform-types apps/delivery/scripts/check-verify-contract.mjs /absolute/path/to/verify/server
```

The existing cases run the real Runway domain and Verify SQLite services, verifying a canonical subject digest, exact policy, issued verdict, refusal of changed inputs and current producer revocation. This increment adds native Source response and Runway draft identity matching through Verify's `inspectSourceRunwayBuildPlan`, including rejection of altered revision/tree/manifest. It verifies these documents remain caller-context and cannot grant execution.

This check **does not fetch or replay a live Source snapshot**. A separate owner-private Source qualification fixture was inspected through its authenticated runtime. Runway's disconnected build-plan adapter accepted matching exact source identifiers but remained unverified and not ready to execute. The private Source and Verify integration records retain the actual repository, tree, commit and manifest references. No test, build or protected publication started.

## Required integration receiver

1. Source machine receiver must authenticate the exact Runway service principal, authorize the repository, and provide immutable objects with complete scope and Source epoch. The owner-private wrapper used for the prototype is not a machine grant.
2. Runway executor must verify transferred bytes and Source manifest, resolve the actual recipe and toolchain identity, pin the action descriptor and outputs, and emit immutable receipts with its own registered producer identity.
3. Verify must accept authorized evidence only for the exact subject and check policies. Exclusions and reused results need independent applicability decisions. Invalidated policy, source, artifact, or producer epoch must hold admission.
4. The deployment leg must bind Verify's current verdict, OpenApproval's applicable decision or purpose-bound permit, Gatekeeper's current action authorization, predecessor receipts, artifact and expected environment generation. Consume the clearance before sending an external mutation, and reconcile an uncertain operation instead of retrying under a new identity.
5. Source guarded default-branch publication must check its own expected ref and policy authority; Runway's success does not automatically publish source.

## Monorepo and performance

Coordinate multiple approved MRs at repository scope. Source constructs an exact combined candidate. Verify retains only applicable evidence, requests missing action results from Runway, and records interactions introduced by the combination. Runway deduplicates identical work under a complete action key. An event processor performs deduplication and generation coalescing; events do not create one full review per delivery notification. Keep all bytes and expensive test work at runners, not inside MCP poll handlers.

The current Source reference runtime is limited to 512 files and 4 MiB. General monorepos require a scalable, authorized Git/object acquisition protocol with partial checkout and explicit input closure, not a claim that the reference implementation qualifies the scale.

## Activation status

- Source: actual owner-scoped D1/R2 runtime, but Verify/Runway provider grants unconfigured and protected publication held.
- Runway: build-plan draft works; native BuildDO connection lacks `BUILD_RUNTIME_URL`, `BUILD_RUNTIME_TOKEN` and `BUILD_RUNTIME_WORKSPACE_ID`.
- Verify: the draft native evidence service and the new metadata comparison exist on [Verify PR #4](https://github.com/gmackie/verify/pull/4). The production Nathan/Gatekeeper grants, trusted Runway producer registration, and OpenApproval provider handshake still require qualification.
- Runway delivery service has local workerd and domain conformance checks. Its physical executor/adapter and external deployment provider effects are not production-qualified.

The next integration test should execute one real immutable Source fixture in Runway under a service principal, capture its produced artifact and runner receipt, and obtain a current Verify verdict. Only after that path passes should the Source merge or Runway deployment permits be enabled.


### Machine source acquisition (implementation)

Runway now has `apps/delivery/src/source-acquisition.ts`: a service-binding-only client for `POST /api/machine/v1/acquire` on Source. It sends deployment-bound Nathan and Gatekeeper grants, validates a short-lived Source response, and verifies every file's SHA-256 and Git blob ID, the canonical Git tree, the Source manifest digest, and the exact commit object. The module has no public UI/API endpoint and returns `dispatchAuthority:false`. It must be called by the future trusted executor before consuming source inputs; it is not used to bypass existing Verify or OpenApproval clearances.

Both Source's matching receiver and Runway's verifier fail closed when their service bindings and registration policies are absent. The current owner-private Source runtime is not yet connected as a registered Nathan/Gatekeeper service in the same Cloudflare account; this code does not claim production execution or proof signing. See [Source PR #2](https://github.com/gmackie/source/pull/2).
