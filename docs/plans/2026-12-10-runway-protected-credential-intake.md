# Runway protected credential intake

Status: host-independent product and integration contract. The metadata preview, synthetic UI and port-driven custody reference engine exist; production capture, custody storage and native provider adapters remain unconnected. Reference-to-reference transfer is planned. No live secret provider is enabled. Updated December 10, 2026.

Complements the [secure-intake plan](2026-12-10-runway-secret-intake.md), [Cloudflare secret lifecycle](2026-12-10-runway-cloudflare-secrets.md), [flight manifests](2026-12-10-runway-flight-manifests.md), and [OpenApproval clearance gates](2026-12-10-runway-openapproval-clearance.md).

## Product contract

Runway owns credential intake and custody. The workflow must work from its own application and through any authorized client that can exchange requirement references and status. A particular editor, desktop application, model provider or agent host is not a required component.

Start with the application requirement: what needs access, for which environment and consumer, and for how long. Runway resolves the destination, approved scope, current policy and permitted supply methods. A person supplies a credential through a qualified isolated surface, or an agent requests a trusted provider operation or supported transfer from an authorized reference. The requesting context receives safe status, references and receipts.

The intended privacy boundary is precise: credential bytes bypass ordinary model messages, tool arguments/results, agent-readable workspaces, shared traces, task events and artifacts. Each capture/provider/consumer path must establish that property. It is not an absolute secrecy guarantee when arbitrary code or a compromised device receives the value.

## Supply methods and implementation status

| Method | Private value path | Requesting context receives | Current scope |
| --- | --- | --- | --- |
| Protected human entry | Independently authenticated isolated surface directly to Runway custody | Request identity, safe status and receipt/reference | `protected-entry` metadata preview, synthetic scenario and capture-port contract; no live collection |
| Provider mint-and-store | Qualified broker calls the provider and stores the one-time result inside trusted execution | Provider identity metadata, status and receipt/reference | `cloudflare-mint` metadata preview, synthetic scenario and custody sequencing reference; no live mint/store |
| Reference-to-reference transfer | Qualified source and destination adapters transfer privately under explicit authority | Source/destination references and operation receipt | Design only; no endpoint, advertised method or live transfer |

The agent names the capability or requirement it needs. There is no general secret-read tool in this contract. A reference identifies a record; possession alone does not authorize reading, copying, using or binding it.

## Protected human entry

### Review and authentication

Runway prepares a bounded request showing purpose, environment, destination account, consumer, scope and lifetime. Those facts come from trusted configuration and current policy. An agent-provided description cannot redirect the credential or substitute for authorization.

The entry destination is associated with a random, non-authorizing request ID. Opening it does not approve the request, authenticate a human or create a credential. The destination independently authenticates the intended person and checks the exact intent, delegation, session, policy revision, ownership epoch and expiry. Enforce the same-user binding required by the selected MCP/OAuth flow; an unrelated signed-in account cannot accidentally complete another person's request.

A URL visible to the model contains only safe routing metadata. It must not carry the credential, personal information, an upload bearer, a pre-authenticated session, an OAuth code or private capture capability in its path, query or fragment. Private transport authority remains confined to the authenticated capture and custody components.

### Isolation before input

The collection surface must be isolated from the requesting agent's ordinary observation and execution capabilities: DOM evaluation, element properties, screenshots, accessibility snapshots, recording, network inspection, debug tools, attachments, draft persistence, analytics and ordinary error reporting. A password mask only changes rendering; code with access to the DOM can still read the value.

Qualify the actual surface and host configuration. A separate authenticated origin can help, but is insufficient if the agent retains browser or operating-system control over it. A native window is also insufficient if the same automation or inspection tools can read it. If the necessary separation cannot be established, disable collection on that surface and provide an independent authenticated human handoff. Never fall back to chat input or a secret-valued tool parameter.

Avoid third-party scripts, persistent browser storage, shared caches and request-body logging. Bind private capture to the exact request and destination. Preserve entered bytes, including intentional whitespace/newlines; validate encoding and size without silent trimming. Return fixed actionable validation codes instead of reflected credentials or raw provider responses.

Clear transient input after completion, cancellation or expiry as a best effort. JavaScript does not guarantee secure memory erasure, and Runway cannot guarantee erasure of the operating-system clipboard. A compromised device, hostile extension or privileged local process is outside this protection boundary.

### Submission and completion

The protected surface sends the value directly to the fixed custody endpoint after fresh authorization. The model and ordinary tool transcript do not receive the value or a redeemable capture handle. The custody service reserves intent durably and checks fencing before the provider write, then returns a safe receipt.

The client observes status and can continue with the reference when the required readiness checks pass. Closing a prompt or cancelling observation is separate from cancelling custody. If a write may have happened, retain its original operation for reconciliation. Optional clients may provide contextual request cards or open the protected destination; Runway's own authenticated flow and metadata API remain usable without them.

The published prototype cannot accept real values. Its disabled credential-entry demonstration is not an operating custody service.

## Agent supply paths

### Provider-side mint-and-store

The agent requests an approved requirement and scope. The broker resolves a registered minter, calls the correct provider API, holds the new value only inside trusted execution, stores it at the approved destination and returns safe metadata. Parent minter credentials remain in the broker rather than ordinary build scripts.

Cloudflare returns a new token value at creation. An ordinary token-returning MCP call that exposes it to the model does not meet this boundary, even if a later call stores it. The qualified broker or a provider-native private handoff must own the value-bearing call from the beginning. [Create tokens through the API](https://developers.cloudflare.com/fundamentals/api/how-to/create-via-api/)

Omitting a token from a script's final output does not establish that nested tool results, exceptions, instrumentation, network traces or executor access cannot expose it. A general agent-authored minting script is not the qualified broker. Use fixed approved operations, filtered responses/errors and an independently assessed value-free telemetry boundary.

Bind the observed provider identity, permissions, resources, account and expiry to the request. A token status check alone does not prove scope or consumer readiness. Provider credential expiry and the Runway use-grant lifetime remain separate, especially for imported credentials whose expiry may be unknown.

### Reference-to-reference transfer

The proposed operation names an authorized source reference and destination requirement. Trusted services resolve both, check source use/export authority and destination provisioning authority, then transfer within qualified private adapters. The receipt records source identity/revision, destination generation and outcome without returning the value. Cross-environment transfer requires its own policy decision; a shared name or common owner is insufficient.

The source backend must actually support the operation. Cloudflare Secrets Store management does not expose stored values through the dashboard or management API. A management reference therefore cannot act as an export mechanism. A supported private runtime/broker capability, a provider remint or protected human supply may be needed. Never simulate transfer with a raw secret-read tool, agent-readable file or chat message. [Manage account secrets](https://developers.cloudflare.com/secrets-store/manage-secrets/)

Source access, destination writes, reference activation and cleanup have independent acknowledgements. Unknown outcomes remain unresolved; they do not authorize another copy, source deletion or new credential. Imported credentials are not automatically revoked when intake fails. No reference-transfer endpoint or method is added by the current increment.

## Safe request context and receipts

The model, tool response, task/thread, shared trace, status card and approval record carry bounded metadata:

| Field | Meaning |
| --- | --- |
| Request/operation ID | Stable correlation and authorized reconciliation; no bearer authority by possession |
| Requirement, environment and consumer | Exact reviewed purpose and target |
| Policy/evidence references | Current decision and observed checks |
| Secret reference/generation | Custody identity or mapping revision, containing no secret bytes |
| Status/reason codes | Pending, stored, uncertain, expired, rejected or the next authorized action |
| Provider receipt identity | Evidence of the limited provider observation that occurred |

Exclude plaintext, partial values, value hashes, raw provider bodies, private capture/upload capabilities and unrestricted secret-file paths. Use fixed error codes and bounded explanations. Storage acknowledgement cannot claim provider validation, consumer usability, successful binding or deployment.

The existing public preview accepts identifiers, method and requested lifetime only. Its strict errors do not echo values or unexpected field names. Future mutation schemas must retain that separation; the protected value transport is not a public preview/tool field.

## MCP and client capabilities

Metadata previews and safe status inspection need no specific editor integration. A capable client may use MCP URL elicitation to open sensitive interaction outside the ordinary client/model data path, on a surface the client/LLM cannot inspect. The destination independently authenticates, and the client presents the destination and obtains the protocol's navigation consent. Sensitive form elicitation must not collect API keys or passwords. [MCP elicitation](https://modelcontextprotocol.io/specification/2026-07-28/client/elicitation)

Negotiate actual client capabilities. A product name or generic browser tool does not establish a protected surface. The fallback is an independent authenticated human handoff, a non-authorizing request reference and later status inspection. It is not a secret-valued form response, ordinary tool call, attachment or shell command.

Future tasks and events carry the same safe metadata. Completing or cancelling a transport task describes observation work; it does not prove storage, approval, provider cancellation or revocation. Deduplicate events, resynchronize gaps through authorized reads, and recheck current authority before use. No event alone grants credential access.

## Separate OpenApproval gates

The implemented OpenApproval bridge currently covers exact flight-leg dispatch. The secret gates below are designed extensions requiring versioned subjects and qualified custody/provider enforcement.

| Gate | Bound intent | Authorized effect |
| --- | --- | --- |
| Provision | Supply method, source reference where applicable, destination requirement/account/store, scope, consumer and lifetime | Mint/store, protected capture/store or supported transfer; no implicit use or deployment |
| Use | Exact consumer or brokered operation, target, scope, lifetime and current grant | One permitted capability; no implicit raw retrieval or arbitrary code execution |
| Bind | Reference generation, environment mapping revision, consumer and reviewed deployment plan | Change that mapping while preserving immutable artifact bundles |
| Deploy | Exact flight subject, source/artifact/configuration identities, environment epoch and Verify evidence | Consume current clearance and execute through the fenced deployment path |

Each gate may resolve automatically under a published deterministic policy or require independent human review. Existing valid authorization carries through its permitted scope without repeated generic prompts. Broader scope, changed targets, policy withdrawal, stale evidence or expired grants require the corresponding fresh decision.

OpenApproval records intent, decision basis, policy/evidence identities, safe references and expiry. It never needs credential bytes or private capture capabilities. Pending retries preserve the reviewed request identity. Opening a review link is not approval. Revoking approval, expiring a use grant, removing a binding and observing provider revocation are distinct outcomes.

## Runtime use and actual secrecy limits

Native bindings are the intended default for approved deployed consumers. Fixed brokered operations are the default for agent actions. The agent can request deployment of a reviewed bundle or a permitted package fetch while a trusted service performs the credential-bearing operation and returns a filtered result.

Any process receiving plaintext can read it. That includes agent-generated scripts, package lifecycle hooks, build tools and commands with injected environment variables or mounted secret files. Hiding the initial value from chat or masking logs does not prevent that code from exporting it. An unrestricted HTTP proxy with a caller-selected destination can create the same exposure.

Plaintext injection therefore requires a separate capability and trust decision. Restrict the consumer, isolation, lifetime and egress as appropriate, and state that the workload has access to the value. The no-ordinary-transcript objective is not a guarantee that arbitrary agent-controlled code cannot access credentials injected into its runtime. Cloudflare/Hetzner placement and private tunnels do not change this boundary.

## Recovery and qualification

The custody reference engine defines durable-claim/CAS interfaces and uncertain outcomes. Its concrete adapters must establish those guarantees in production. Mint and store are separate mutations: retain the exact minted provider identity, never remint after a lost response without reconciliation, and perform only separately authorized cleanup against the credential created by that operation. A pasted or transferred pre-existing credential is not an automatic cleanup target.

Intake creates a new destination generation rather than overwriting an existing environment mapping silently. Storage, provider check, consumer check, binding and usability remain separate observations. A Secrets Store name is a mutable provider slot; a Runway generation convention does not make it an immutable provider value version.

Before enabling a path, qualify its actual capture/provider/consumer configuration with canaries across success, rejection, cancellation, expiry and uncertain outcomes. Cover model messages, tool inputs/results, DOM and screen access, transcripts, logs, traces, errors, local files, caches, backups and artifacts. Redaction is supplemental; keeping bytes out of those paths is the primary control.

Acceptance evidence includes exact destination/identity binding, cross-session/replay refusal, unchanged bytes, durable restart/reconciliation, no blind mutation retry, current OpenApproval decisions and real consumer observation. Exercise the same requirement through Runway's UI and a metadata-only agent client to establish independence from a particular host.

The production sequence is a concrete durable custody service, one qualified provider mint/store path, one isolated human-entry path, one real application requirement with separate use/bind/deploy clearance, and supported reference transfer afterward. The current prototype remains synthetic and live providers remain disabled until those boundaries are established.
