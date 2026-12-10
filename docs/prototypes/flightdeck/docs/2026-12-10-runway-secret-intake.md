# Runway secure secret intake for people and agents

Status: product prototype, authenticated metadata preview, and port-driven custody reference engine implemented. Durable custody service, native provider adapters, and protected T3 handoff are not connected. Research checked December 10, 2026. Complements the [flight manifest](2026-12-10-runway-flight-manifests.md), [Cloudflare secrets lifecycle](2026-12-10-runway-cloudflare-secrets.md), and [T3 integration handoff](2026-12-10-runway-t3-secret-intake.md).

## Product promise

A person or agent should be able to say “give this application the access it needs,” review an understandable purpose and destination, and receive a usable reference with clear evidence. Credential values should travel through a dedicated trusted path. The conversation, tool result, manifest, source tree, task, and build artifact carry intent, status, and references.

Runway is the custody and capability broker for this experience. Cloudflare Secrets Store holds reusable values. Nathan identifies the human, agent, and delegated client; People/Atlas supply ownership; Gatekeeper and OpenApproval determine whether the specific operation is allowed. Source and Verify bind code and acceptance evidence. Create supplies application requirements. Runway attaches the approved reference to a flight leg through a separate binding clearance. Provisioning a credential does not silently deploy it.

This is a default workflow across the gmacko suite, including T3 Code and the existing Hetzner fleet. It should remove the need to copy credentials through chat, shell history, repository configuration, or CI variables merely to give an agent a capability. An already exposed value cannot be made private retroactively; offer replacement/rotation without forwarding that value through another model call.

## Current delivery and honest boundaries

| Surface | Implemented in this increment | Live boundary still outstanding |
| --- | --- | --- |
| Runway Secrets UI | Environment/requirement views, two intake demos, receipt-only transcript, expiry, acknowledgement loss and revocation states | Synthetic only; no editable credential input, network collection, live storage, or grants |
| Core preview | Closed metadata schemas, canonical policy/environment digest, exact consumer and lifetime checks | A preview cannot issue a session or authorize custody |
| REST/MCP | Authenticated intake preview with a separate secrets-inspection permission | No value-bearing public tool or credential mutation route |
| Custody engine | Trusted-port protocol for mint/store and private capture, durable-journal contract, fenced transitions and compensation states | Journal implementation, provider adapter, identity/delegation adapter, runtime binding and conformance |
| T3 | Audited existing private card, storage, input and provider integration seams | Dedicated Runway destination-bound consumer and qualified protected surface |

The existing Site MCP gateway remains its remote-build gateway. New backend tools are in the delivery application PR; publishing the design reference does not expose an unqualified intake service through that gateway.

## Start from the requirement

The main UI is a short list of application requirements for the selected environment. Show purpose, approved consumer, provider, requested scope, expiry/renewal, owner, readiness and the next useful action. “Source access for staging” is more useful than an undifferentiated list of opaque vault keys. Values, partial values, value hashes, one-use capture handles and provider credentials are absent from the list and its exports.

Selecting a missing requirement opens one bounded request. The request review shows the environment, account, application, consumer, operation, permission template and lifetime. The system chooses a supported supply method: provider mint, private paste, or an existing authorized reference. The two implemented demonstrations are provider mint and T3 private entry; reference reuse is a future policy-controlled operation.

Within an existing delegation policy, an agent may request and complete an authorized provider mint without another generic approval prompt. Policy changes, broader scope, sensitive destinations or a required stronger human identity proof follow the applicable approval path. The UI should explain the actual reason and show the exact request. Approving access is separate from exposing a value to the agent.

After supply, a compact receipt progresses through **stored**, **provider checked**, **consumer checked**, and **bound**. These are separate observations. A successful storage write is not a successful API call, a functional runtime credential, a deployment, or a promise that the value is immutable. The agent gets a scoped reference and status; a failed requirement remains actionable without asking the user to paste it again blindly.

## Cloudflare mint and store

The installed Cloudflare MCP provides generic API discovery and execution. A normal token-create response contains the newly minted value. Therefore the generic connector is not inherently a secret-safe minting surface. The intended product operation is a fixed **mint-and-store** broker command: select an approved policy template, mint through the correct Cloudflare API, retain the response value only within trusted execution, store it, and return an allowlisted receipt.

A provider may eventually supply its own private receipt/handle handoff. Until that integration is qualified, Runway's trusted broker must own the value-bearing API call. A client should not mint normally, expose the response to the model, and then ask Runway to hide it. A generic Code Mode script that omits the value from its final print is also not sufficient evidence about nested exceptions, instrumentation, response capture and executor access.

Account-owned tokens use the account token API. User-owned token provisioning requires a separate registration and is outside the initial adapter. The API supports expiry and policy fields; permission-group and resource identities must come from reviewed provider metadata. The broker must compare observed token permissions/resources/account/expiry with the approved template. A token verification endpoint establishes limited validity/status information and does not itself prove scope adequacy. Verify the newly minted credential, not the connector's existing bearer token. [Create tokens via API](https://developers.cloudflare.com/fundamentals/api/how-to/create-via-api/) · [Account token create](https://developers.cloudflare.com/api/resources/accounts/subresources/tokens/methods/create/) · [Account token verification](https://developers.cloudflare.com/api/resources/accounts/subresources/tokens/methods/verify/)

Use separate narrowly provisioned minter and storage capabilities where the provider permits. The ordinary build process never gets the parent minter credential. A token created for deployment belongs to the trusted deploy executor; giving it to arbitrary package scripts would expand the trust boundary to those scripts. Initial bootstrap remains an explicit account-owner procedure with auditable scope.

The broker journals intent before any remote mutation. Once mint succeeds, it records the exact token identity before attempting storage. A lost mint response is unresolved: do not issue another token automatically. If storage fails after a known mint, cleanup can revoke only the exact newly minted token under a separately authorized compensation operation. Failed or uncertain revocation remains visible and blocks readiness. Never revoke an imported/pasted credential merely because intake failed.

## Private paste from T3 Code

T3 already has a private card and one-use reference mechanism. The inspected implementation avoids placing the value in its normal orchestration record, but it is not yet the end-to-end Runway path. It uses the main renderer, permits a reveal action, stages values in restricted local files, trims input, and redeems references by project rather than by a specific Runway destination. Its file-delivery alternative intentionally exposes a path to the agent's shell. The [T3 handoff](2026-12-10-runway-t3-secret-intake.md) records the pinned source and concrete changes.

The preferred first production route is a Runway-owned secure intake page opened deliberately from a trusted T3 request card. The URL contains only a random, non-authorizing request ID. The page independently authenticates the person and binds that human to the requester/delegation, host session, environment, consumer and intake intent. It sends the value directly to the custody service. T3 receives completion status and a receipt. A bearer upload capability must not be placed in a model-visible URL, query string, fragment, message or notification.

MCP URL elicitation is designed for sensitive interactions outside the model/client data path. Form elicitation must not collect passwords, API keys or access tokens. The URL must not provide pre-authenticated protected access, and the client must show the destination and obtain navigation consent. The destination must open on a surface the client/LLM cannot inspect. Current T3 Codex and Claude integrations cancel URL elicitation; ACP support depends on its provider flavor. This capability must be implemented and advertised honestly before relying on it. [MCP elicitation](https://modelcontextprotocol.io/specification/2026-07-28/client/elicitation)

For a native T3 experience, add a Runway-specific capture mode and fixed consumer. The capture session and value never become an ordinary tool argument. A host-owned private handle goes directly to the registered Runway bridge, and the model receives only a non-authorizing Runway reference and receipt. Bind human, agent delegation, project, host, session, request, destination, policy revision, ownership epoch and expiry. Reject cross-target, expired, replayed and superseded capture attempts.

Qualify the protected surface independently from the ordinary card. Keep it outside general browser evaluation, screenshots, accessibility snapshots, preview automation, recordings, debug inspection, attachments, draft persistence and analytics paths available to agents. Avoid third-party scripts and persistent browser storage. Preserve exact input bytes without trimming. Clear the in-memory field after completion/cancel as a best effort; do not claim JavaScript garbage collection securely erases memory or that Runway can erase the OS clipboard. Protection from a compromised OS, privileged local process or hostile extension is outside this guarantee.

The prototype deliberately cannot accept real values. A password-masked textbox in an unconnected demo would create the wrong expectation and an unnecessary place for credentials to land.

## Custody, authority and use

There are three distinct objects:

| Object | Carries | Authority |
| --- | --- | --- |
| Secret requirement/reference | Logical purpose, environment, consumer and versioned mapping metadata | None by possession; every lookup/use is authorized |
| Intake session | Exact target, verified identity/delegation, expiry, fence and one operation | Private, narrow provisioning capability; never returned as a general agent bearer handle |
| Use grant | Allowed operation, target, consumer, lifetime and policy evidence | Enforced at the operation/binding boundary; separate from storage |

Native runtime bindings are the default for deployed Workers. Brokered operations are the default for agent actions: the broker performs a fixed, approved provider operation and returns an allowlisted result. A general “get secret” tool, arbitrary shell execution with credential injection, or arbitrary HTTP proxy would defeat that separation. Provider errors and responses also need operation-specific filtering because they can contain sensitive response data.

A process that receives plaintext through an environment variable can read and exfiltrate it. That includes agent-controlled build or shell code. If a workload truly requires raw injection, present it as a separate capability and trust decision, restricted to an isolated approved consumer with short-lived credentials and explicit egress rules. Do not advertise that mode as preventing the agent's code from accessing the value. The current intake prototype and broker reference do not implement such a mode.

Grant expiry blocks future authorized uses. It does not prove that an independently held external bearer credential has expired or been revoked. Imported credentials may have unknown provider expiry until inspected. Native bindings can remain installed after a Runway metadata grant changes; revocation must include provider action or binding removal and observed consumer behavior. Avoid a reassuring green “revoked” state until that evidence exists.

## Cloudflare storage and environment semantics

The custody target is an account-local Secrets Store with the required service scope. New intake uses a new generation name. It does not overwrite an existing environment slot or alter a flight leg automatically. A separate observed binding proposal advances the environment mapping and receives deployment clearance. Store/name references are mutable provider slots; a generation name is a Runway governance convention, not an immutable provider value version.

Cloudflare's management surface is write-only for secret values after creation. Runtime services associated with a secret can consume it. Current documented beta limits are one store and 100 production secrets per account, with values up to 65,536 bytes. Retained generations and bootstrap/state secrets consume capacity. A quota check needs to reserve headroom; metadata inspection alone cannot reserve storage capacity. [Manage account secrets](https://developers.cloudflare.com/secrets-store/manage-secrets/) · [Create a secret](https://developers.cloudflare.com/api/secrets-store/secrets/methods/create/)

Account isolation matters. A shared store or name prefix is not a security boundary against a privileged account token. Cloudflare's API permission needed to bind Secrets Store secrets also permits management operations; the human Deployer role has a different boundary. Keep broad provider credentials in the trusted broker and enforce narrower Runway capabilities there. [Access control](https://developers.cloudflare.com/secrets-store/access-control/)

Alchemy continues to consume reviewed references. Application values should not enter Alchemy programs, resource inputs, state, plans or logs. The custody service provisions the value, an environment binding proposal names it, and the deployment adapter resolves that reference. Runtime rotation still needs the Worker/DO/Workflow/Container qualification described in the [secrets lifecycle plan](2026-12-10-runway-cloudflare-secrets.md).

## Durable state and failure behavior

The target custody service uses a Durable Object coordination boundary and a persistent metadata journal. Atomic claim must reserve both request identity and idempotency identity. Before mint, capture redemption, store and compensation, journal the fenced operation intent. Revalidate identity/policy and target at mutation boundaries. A lease timeout or object eviction never authorizes another blind write.

| Observation | Required behavior |
| --- | --- |
| Duplicate request or private handle reuse | Return original authorized state, or reject mismatched intent; no repeated capture or mint |
| Lost mint response | Unknown outcome; reconcile exact operation evidence before another credential is created |
| Mint confirmed, storage rejected | Preserve minted identity; attempt only separately authorized exact-token compensation |
| Storage response lost | Keep stored outcome unresolved; do not report absence or automatically submit again |
| Metadata says a secret exists | Record that limited observation; it does not prove value identity, privileges or functional access |
| Cancel before mutation | Close intake and prevent capture/provider dispatch |
| Cancel races a write | Preserve the actual receipt/unknown outcome and cleanup obligations; do not claim nothing was stored |
| Scope, mapping or ownership changes | Reject stale execution; compensation uses the original exact target under current cleanup authority |
| Provider exception contains sensitive content | Return a fixed error/status code; never serialize the nested exception |
| Runway recovery after crash | Reconcile the durable journal and provider receipts; never reconstruct the credential from logs |

The reference engine implements these state boundaries through required ports. Its fake journal proves protocol behavior in tests; it does not establish durable exactly-once execution. Provider adapters must enforce fences and disable transparent mutation retries. Typed interfaces are not proof of authenticated identity, durable state, quota reservation or provider semantics.

## API, MCP and authorization

The implemented operation is `runway_secret_intake_preview`, also `POST /api/v1/workspaces/:workspaceId/secrets/intake/preview`. Inputs are only `systemId`, `environmentId`, `requirementId`, `consumerId`, `method` and `accessTtlSeconds`. Methods are `cloudflare-mint` and `t3-private`. Account/store, scope template, maximum lifetime, environment revision and ownership epoch come from server configuration.

The endpoint requires the Nathan scope `runway:secrets:read` and Gatekeeper action `runway.secret.inspect` against the workspace's registered `secrets` resource. Ordinary `flightdeck:read` or `flightdeck:write` is insufficient for intake-policy inspection. Existing manifest leg binding references remain delivery metadata under their existing policy; they expose no values. This distinction avoids implying that the new scope silently changes historical access rules.

`RUNWAY_SECRET_POLICIES` is a bounded deployment-owned registry matched against `RUNWAY_ENVIRONMENTS`. The preview digest covers actual policy and environment content, not only their revision labels. Closed schemas reject value, handle and destination injection; errors are opaque. API schema discovery advertises the new read scope, while Nathan registration and configured requested scopes must be updated deliberately before a caller can obtain it.

Future commands are request, status, cancel, mint-and-store, use, bind, rotate and revoke. Each needs its own server-enforced authorization and evidence contract. Do not advertise unimplemented mutation tools. A task or completion notification contains request/receipt IDs and safe status only; it never transports the value. The current MCP read-only preview does not require a protocol migration or change legacy tools.

## Make this the golden path

Create templates should declare logical requirements and approved consumer patterns. T3 should show contextual setup requests beside the blocked task. Runway should show what is missing, who can supply it, what the agent will be allowed to do, and whether the consumer actually works. Atlas/People should identify ownership and offboarding responsibility. Source checks should catch accidental committed values; Verify should evaluate intake/binding evidence rather than treating a passing credential-shaped string check as proof.

Documentation and agent skills should teach a short routine: request a requirement, choose an authorized supply path, wait for the receipt, perform an approved use or propose a binding, and reconcile uncertainty. Teach agents to rotate an exposed credential rather than quote it back. Keep consent concise and contextual, and avoid repeated approval prompts for unchanged operations covered by an existing grant.

Measure request-to-ready time, completion/abandonment, unnecessary approval count, false-ready incidents, unresolved orphan credentials, revocation confirmation time and rotation success. The target for credential-bearing model messages, tool arguments/results, ordinary traces and artifacts is zero. These are product objectives, not measured production claims. Canary evidence must cover every ingress, exception, trace, cache, backup and egress path; a regex redactor is only supplemental defense.

## Implementation milestones

1. **This change:** reference-only preview and policy boundary, custody protocol tests, interactive failure/recovery prototype, grounded T3 handoff.
2. **Durable custody service:** concrete DO journal, identity/delegation adapter, registered target policy, fixed provider transports, value-free telemetry and lifecycle recovery.
3. **One synthetic Cloudflare canary:** mint with finite expiry, verify actual permissions, store/readiness observation, exact-token cleanup, lost-response and restart evidence.
4. **Protected T3 handoff:** fixed-destination bridge and qualified host surface, direct receipt-only completion, no file fallback, raw-byte and cross-session tests.
5. **First application requirement:** use a brokered operation or native binding, obtain independent Verify evidence, and exercise rotation/revocation with real consumer observation.
6. **Suite rollout:** Create templates, T3 task UX, People ownership, Source/Verify policy checks, and one controlled ForgeGraph environment migration.

Advance based on observed guarantees. The first production demonstration should show the same task completed by a person and an agent while the credential never enters their shared conversation, and should show a lost acknowledgement handled without creating a second credential.

## Clearance integration follow-up

The [OpenApproval clearance plan](2026-12-10-runway-openapproval-clearance.md) provides the automatic/manual authority contract, stable pending retries and separate execution claims. Its implemented adapter covers flight-leg dispatch; custody, use and binding gates remain future integrations with this engine. Mint/store authorization never grants use, binding or deployment authority. Keep secret values and private capture capabilities outside approval records, and keep current Nathan agent grants separate from independently verified human review.
