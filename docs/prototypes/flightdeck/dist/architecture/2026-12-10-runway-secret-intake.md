# Runway secure secret intake for people and agents

Status: product prototype, authenticated metadata preview, and port-driven custody reference engine implemented. Durable custody service, native provider adapters, and protected credential entry are not connected. Research checked December 10, 2026. Complements the [flight manifest](2026-12-10-runway-flight-manifests.md), [Cloudflare secrets lifecycle](2026-12-10-runway-cloudflare-secrets.md), and [protected credential intake contract](2026-12-10-runway-protected-credential-intake.md).

## Product promise

A person or agent should be able to say “give this application the access it needs,” review an understandable purpose and destination, and receive a usable reference with clear evidence. Credential values should travel through a dedicated trusted path. The conversation, tool result, manifest, source tree, task, and build artifact carry intent, status, and references.

Runway is the custody and capability broker for this experience. Cloudflare Secrets Store holds reusable values. Nathan identifies the human, agent, and delegated client; People/Atlas supply ownership; Gatekeeper and OpenApproval determine whether the specific operation is allowed. Source and Verify bind code and acceptance evidence. Create supplies application requirements. Runway attaches the approved reference to a flight leg through a separate binding clearance. Provisioning a credential does not silently deploy it.

This is a default workflow across the gmacko suite and the existing Hetzner fleet, independent of any particular editor, agent host or desktop application. It should remove the need to copy credentials through chat, shell history, repository configuration, or CI variables merely to give an agent a capability. An already exposed value cannot be made private retroactively; offer replacement/rotation without forwarding that value through another model call.

## Current delivery and honest boundaries

| Surface | Implemented in this increment | Live boundary still outstanding |
| --- | --- | --- |
| Runway Secrets UI | Environment/requirement views, two intake demos, receipt-only transcript, expiry, acknowledgement loss and revocation states | Synthetic only; no editable credential input, network collection, live storage, or grants |
| Core preview | Closed metadata schemas, canonical policy/environment digest, exact consumer and lifetime checks | A preview cannot issue a session or authorize custody |
| REST/MCP | Authenticated intake preview with a separate secrets-inspection permission | No value-bearing public tool or credential mutation route |
| Custody engine | Trusted-port protocol for mint/store and private capture, durable-journal contract, fenced transitions and compensation states | Journal implementation, provider adapter, identity/delegation adapter, runtime binding and conformance |
| Protected human entry | Host-independent destination-bound intake contract and synthetic request/status experience | Isolated authenticated input surface, private direct transport and conformance |
| Reference transfer | Source/destination authorization and recovery requirements specified | Qualified provider-side transfer adapter; no live route or method |

The existing Site MCP gateway remains its remote-build gateway. New backend tools are in the delivery application PR; publishing the design reference does not expose an unqualified intake service through that gateway.

## Start from the requirement

The main UI is a short list of application requirements for the selected environment. Show purpose, approved consumer, provider, requested scope, expiry/renewal, owner, readiness and the next useful action. “Source access for staging” is more useful than an undifferentiated list of opaque vault keys. Values, partial values, value hashes, one-use capture handles and provider credentials are absent from the list and its exports.

Selecting a missing requirement opens one bounded request. The request review shows the environment, account, application, consumer, operation, permission template and lifetime. The system chooses a supported supply method: provider mint, private paste, or an existing authorized reference. The two implemented demonstrations are provider mint and protected human entry; reference-to-reference transfer is a future policy-controlled operation. The agent requests those operations by intent and safe references; credential bytes travel only within the protected capture or provider path.

Within an existing delegation policy, an agent may request and complete an authorized provider mint without another generic approval prompt. Policy changes, broader scope, sensitive destinations or a required stronger human identity proof follow the applicable approval path. The UI should explain the actual reason and show the exact request. Approving access is separate from exposing a value to the agent.

After supply, a compact receipt progresses through **stored**, **provider checked**, **consumer checked**, and **bound**. These are separate observations. A successful storage write is not a successful API call, a functional runtime credential, a deployment, or a promise that the value is immutable. The agent gets a scoped reference and status; a failed requirement remains actionable without asking the user to paste it again blindly.

## Cloudflare mint and store

The installed Cloudflare MCP provides generic API discovery and execution. A normal token-create response contains the newly minted value. Therefore the generic connector is not inherently a secret-safe minting surface. The intended product operation is a fixed **mint-and-store** broker command: select an approved policy template, mint through the correct Cloudflare API, retain the response value only within trusted execution, store it, and return an allowlisted receipt.

A provider may eventually supply its own private receipt/handle handoff. Until that integration is qualified, Runway's trusted broker must own the value-bearing API call. A client should not mint normally, expose the response to the model, and then ask Runway to hide it. A generic Code Mode script that omits the value from its final print is also not sufficient evidence about nested exceptions, instrumentation, response capture and executor access.

Account-owned tokens use the account token API. User-owned token provisioning requires a separate registration and is outside the initial adapter. The API supports expiry and policy fields; permission-group and resource identities must come from reviewed provider metadata. The broker must compare observed token permissions/resources/account/expiry with the approved template. A token verification endpoint establishes limited validity/status information and does not itself prove scope adequacy. Verify the newly minted credential, not the connector's existing bearer token. [Create tokens via API](https://developers.cloudflare.com/fundamentals/api/how-to/create-via-api/) · [Account token create](https://developers.cloudflare.com/api/resources/accounts/subresources/tokens/methods/create/) · [Account token verification](https://developers.cloudflare.com/api/resources/accounts/subresources/tokens/methods/verify/)

Use separate narrowly provisioned minter and storage capabilities where the provider permits. The ordinary build process never gets the parent minter credential. A token created for deployment belongs to the trusted deploy executor; giving it to arbitrary package scripts would expand the trust boundary to those scripts. Initial bootstrap remains an explicit account-owner procedure with auditable scope.

The broker journals intent before any remote mutation. Once mint succeeds, it records the exact token identity before attempting storage. A lost mint response is unresolved: do not issue another token automatically. If storage fails after a known mint, cleanup can revoke only the exact newly minted token under a separately authorized compensation operation. Failed or uncertain revocation remains visible and blocks readiness. Never revoke an imported/pasted credential merely because intake failed.

## Protected credential entry for people

Runway owns a host-independent intake contract. A person may open its protected entry surface from the Runway application or an authorized request/status card in any capable client. The destination authenticates the person independently and binds the intake to the requester/delegation, workspace, environment, consumer, exact intent, policy and expiry. It sends credential bytes directly to the custody service. The conversation and requesting client receive safe status and a receipt.

The navigation URL contains only a random, non-authorizing request ID. No bearer upload capability, secret, OAuth code or pre-authenticated protected access belongs in a model-visible URL, query string, fragment, message or notification. Current identity, intent and policy are rechecked at the destination and before each custody mutation. A client that supports only references can still request and observe the workflow; it does not need a native secret-entry integration.

The input surface must be isolated from ordinary agent-accessible DOM evaluation, screenshots, accessibility snapshots, recording, debug inspection and telemetry. A password mask only changes rendering; it does not prevent a script from reading an input value. If the available surface cannot enforce the required separation, keep entry disabled and provide an authorized handoff to an independently authenticated protected surface. Preserve exact input bytes without trimming, avoid persistent browser storage and third-party scripts, and clear transient input after completion/cancel as a best effort. No claim is made that JavaScript erases memory securely, that Runway can erase an operating-system clipboard, or that this protects against a compromised device.

MCP URL elicitation is the standard mechanism for sensitive interactions outside the ordinary client/model data path when the client supports the required protected surface. Form elicitation must not collect API tokens or passwords. Clients must show the destination, obtain the required navigation consent and keep credentials out of the tool conversation. When these capabilities are unavailable, return the request reference and independent authenticated handoff; never fall back to a secret-valued tool argument. [MCP elicitation](https://modelcontextprotocol.io/specification/2026-07-28/client/elicitation)

The [protected credential intake contract](2026-12-10-runway-protected-credential-intake.md) specifies the request, capture, custody, receipt and qualification boundaries. Its optional host adapters are convenience integrations, not a dependency of Runway. The published prototype cannot accept real values and no live protected capture provider is enabled.

## Provider-side reference transfer for agents

An agent may need to connect an existing authorized credential to a new Runway requirement without viewing it. The proposed transfer operation takes a source reference and the desired requirement/consumer. Trusted configuration resolves the source backend and destination; current policy independently authorizes source use and destination custody. A qualified broker performs the transfer inside its private value path and returns only the new reference and receipt. Possessing the source reference alone grants no read or transfer authority.

This is a planned capability, not an implemented endpoint or intake method. A source must actually support authorized provider-side transfer or consumption. Cloudflare Secrets Store management does not expose stored values, so a management reference alone cannot be treated as an export mechanism. Use a supported private runtime/broker capability, provider remint, or protected human supply as the authorized workflow requires. Never route the value through an ordinary read tool, agent-generated script, temporary agent-readable file or chat message to complete a transfer. Source and destination mutation acknowledgements remain separate; uncertain outcomes require reconciliation against the original operation identity.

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

The implemented operation is `runway_secret_intake_preview`, also `POST /api/v1/workspaces/:workspaceId/secrets/intake/preview`. Inputs are only `systemId`, `environmentId`, `requirementId`, `consumerId`, `method` and `accessTtlSeconds`. Methods are `cloudflare-mint` and `protected-entry`. The protected-entry method is client-independent; reference transfer is not an implemented method. Account/store, scope template, maximum lifetime, environment revision and ownership epoch come from server configuration.

The endpoint requires the Nathan scope `runway:secrets:read` and Gatekeeper action `runway.secret.inspect` against the workspace's registered `secrets` resource. Ordinary `flightdeck:read` or `flightdeck:write` is insufficient for intake-policy inspection. Existing manifest leg binding references remain delivery metadata under their existing policy; they expose no values. This distinction avoids implying that the new scope silently changes historical access rules.

`RUNWAY_SECRET_POLICIES` is a bounded deployment-owned registry matched against `RUNWAY_ENVIRONMENTS`. The preview digest covers actual policy and environment content, not only their revision labels. Closed schemas reject value, handle and destination injection; errors are opaque. API schema discovery advertises the new read scope, while Nathan registration and configured requested scopes must be updated deliberately before a caller can obtain it.

Future commands are request, status, cancel, mint-and-store, use, bind, rotate and revoke. Each needs its own server-enforced authorization and evidence contract. Do not advertise unimplemented mutation tools. A task or completion notification contains request/receipt IDs and safe status only; it never transports the value. The current MCP read-only preview does not require a protocol migration or change legacy tools.

## Make this the golden path

Create templates should declare logical requirements and approved consumer patterns. Authorized clients should show contextual setup requests beside the blocked task and return safe request/status references. Runway should show what is missing, who can supply it, what the agent will be allowed to do, and whether the consumer actually works. Atlas/People should identify ownership and offboarding responsibility. Source checks should catch accidental committed values; Verify should evaluate intake/binding evidence rather than treating a passing credential-shaped string check as proof.

Documentation and agent skills should teach a short routine: request a requirement, choose an authorized supply path, wait for the receipt, perform an approved use or propose a binding, and reconcile uncertainty. Teach agents to rotate an exposed credential rather than quote it back. Keep consent concise and contextual, and avoid repeated approval prompts for unchanged operations covered by an existing grant.

Measure request-to-ready time, completion/abandonment, unnecessary approval count, false-ready incidents, unresolved orphan credentials, revocation confirmation time and rotation success. The target for credential-bearing model messages, tool arguments/results, ordinary traces and artifacts is zero. These are product objectives, not measured production claims. Canary evidence must cover every ingress, exception, trace, cache, backup and egress path; a regex redactor is only supplemental defense.

## Implementation milestones

1. **This change:** reference-only preview and policy boundary, custody protocol tests, interactive failure/recovery prototype, host-independent protected-intake design.
2. **Durable custody service:** concrete DO journal, identity/delegation adapter, registered target policy, fixed provider transports, value-free telemetry and lifecycle recovery.
3. **One synthetic Cloudflare canary:** mint with finite expiry, verify actual permissions, store/readiness observation, exact-token cleanup, lost-response and restart evidence.
4. **Protected human entry:** isolated authenticated surface, fixed-destination private transport, receipt-only completion, exact-byte preservation and cross-session tests. Qualify optional client integrations against this contract.
5. **First application requirement:** use a brokered operation or native binding, obtain independent Verify evidence, and exercise rotation/revocation with real consumer observation.
6. **Suite rollout:** Create templates, client-independent task UX, People ownership, Source/Verify policy checks, qualified reference transfer where supported, and one controlled ForgeGraph environment migration.

Advance based on observed guarantees. The first production demonstration should show the same task completed by a person and an agent while the credential never enters their shared conversation, and should show a lost acknowledgement handled without creating a second credential.

## Clearance integration follow-up

The [OpenApproval clearance plan](2026-12-10-runway-openapproval-clearance.md) provides the automatic/manual authority contract, stable pending retries and separate execution claims. Its implemented adapter covers flight-leg dispatch; secret provisioning, use and binding gates remain future integrations with this engine.

| Gate | Exact authorized operation | What its decision does not imply |
| --- | --- | --- |
| Provision | Mint/store, protected capture/store, or supported reference transfer into an exact requirement and destination | Permission to use the credential or change a deployed binding |
| Use | A bounded broker operation or approved runtime consumer under a current grant | Permission to reveal the value, change scope or bind another environment |
| Bind | Advance a specific environment mapping to a reviewed reference/generation | Permission to deploy arbitrary artifact bytes or other mappings |
| Deploy | Execute the exact verified flight-leg subject and environment configuration | Proof of consumer health, provider revocation or downstream effect |

Each gate can resolve through automated policy or a required independent human review. Within an existing valid policy grant, avoid repeated generic prompts; broader scope, a changed consumer or an expired/revoked grant requires the appropriate fresh decision. Stable pending retries retain the same reviewed intent and never become success merely because a user opened a review page. Keep values and private capture capabilities outside approval records. Current Nathan agent grants remain separate from independently verified human review. No live secret provider is enabled by this contract.
