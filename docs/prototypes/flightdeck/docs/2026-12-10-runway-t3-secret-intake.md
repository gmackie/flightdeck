# Runway and T3 Code: secure secret intake handoff

Status: source audit and proposed T3 integration; no T3 changes or live secret custody implemented in this increment. Complements the [Runway secure secret intake plan](2026-12-10-runway-secret-intake.md).

Verified December 10, 2026. Read-only source audit of `gmackie/t3code`, default branch `custom-local`, at commit `667920e7039900c2042ad7830d7068a6a94d48bf`. This is the inspected GitHub snapshot, not an assertion that every running T3 deployment has that revision. Available connector metadata was inspected without invoking secret collection. No credentials, unrelated conversations, or environment secret values were read; no remote writes were performed.

## Conclusion

T3 Code already provides a useful private secret request card and one-use references. Runway should integrate with that user experience while adding a destination-bound intake and receipt protocol. The existing card is not yet a Runway upload integration and its storage/renderer boundaries do not justify a blanket claim that agents cannot access the secret.

For the strongest initial route, Runway should host the credential entry page on its own authenticated secure origin and let T3 display a reference-only request/status card. A later native T3 capture bridge can be qualified against the same intake contract. The normal agent API should never accept or return the plaintext value.

## Confirmed current functionality

The available `request_secret` MCP tool describes a private card returning a one-use `secretRef`, or a private file path when the user selects `delivery: "file"`. Its current exposed input includes label, reason, placeholder, timeout and idempotency key. The default wait is ten minutes. It should not be called while merely designing this feature; no actual credential is necessary.

The public source has a larger version of the tool with optional URL, multi-field, and already-pasted `value` modes. That mismatch is another reason to negotiate capabilities rather than assume every installed client supports the latest source API. The `value` mode already has the secret in tool/model context and writes it to a file; it cannot retroactively make a chat paste private.

Source: [orchestrator tool](https://github.com/gmackie/t3code/blob/667920e7039900c2042ad7830d7068a6a94d48bf/apps/server/src/mcp/toolkits/orchestrator/tools.ts), [wire contracts](https://github.com/gmackie/t3code/blob/667920e7039900c2042ad7830d7068a6a94d48bf/packages/contracts/src/orchestratorMcp.ts), [user documentation](https://github.com/gmackie/t3code/blob/667920e7039900c2042ad7830d7068a6a94d48bf/docs/user/secrets.md).

### Lifecycle and model boundary

`OrchestratorMcpService.requestSecret` requires a live run owned by the calling MCP provider session. It records a `secret_request` item containing label/reason/URL/delivery/status. The private answer goes through an authenticated client RPC to `SecretRequests.answer`, not a user chat message. Only request status is dispatched into orchestration records. Pending cards close on timeout, interruption or a superseded run/root. The request returns a one-use reference after save, rather than the value.

`SecretRequests` derives opaque references with HMAC over thread and turn-item identities. Stored entries contain project ID, value and save time. Consumption verifies the project, rejects references older than 24 hours, serializes readers, deletes the stored value, and only then returns it to the consuming server code. Deletion failure prevents the value from being handed out. Existing tests cover wrong-project rejection, race behavior, expiry, terminal-run refusal, and trace attributes omitting a synthetic canary.

That is a strong ordinary transcript boundary. It is not a destination-bound capability: the stored record and `consume({ref, projectId})` API do not bind a Runway account, environment, requirement, intake, host origin, consumer operation, thread, run or caller identity at redemption. HMAC derivation from a thread does not itself enforce thread ownership at consumption.

Sources: [request lifecycle](https://github.com/gmackie/t3code/blob/667920e7039900c2042ad7830d7068a6a94d48bf/apps/server/src/mcp/OrchestratorMcpService.ts), [SecretRequests](https://github.com/gmackie/t3code/blob/667920e7039900c2042ad7830d7068a6a94d48bf/apps/server/src/secrets/SecretRequests.ts), [tests](https://github.com/gmackie/t3code/blob/667920e7039900c2042ad7830d7068a6a94d48bf/apps/server/src/secrets/SecretRequests.test.ts).

### UI and transport

The web secret card stores entered values in React component state. It uses password input masking, disables spelling/capitalization/autofill hints, and offers a human reveal toggle. It clears fields before successful close, restores values on a failed submit, and suppresses generic command failure/defect reporting because errors can contain the request. The helper maps unknown failures to opaque messages. Values currently get trimmed by `secretRequestAnswerInput`.

The mobile card uses analogous shared client contracts. iOS/React Native uses secure text entry and disables autofill hints. Android has a dedicated native EditText wrapper to opt out of credential autofill. These are useful privacy affordances; password masking does not stop DOM inspection, renderer compromise, screenshots after reveal, or a privileged local process.

The clients send `secretsAnswerRequest` to the server that owns the environment. `ws.ts` annotates only thread ID before calling `SecretRequests.answer`. A reference answer requires both orchestration-operate and provider-manage permissions. Typed answers use the RPC's ordinary required orchestration scope. This audit did not establish full end-to-end payload-log absence across every deployed proxy, crash reporter, transport and host; qualify those with canaries before stronger claims.

Sources: [web card](https://github.com/gmackie/t3code/blob/667920e7039900c2042ad7830d7068a6a94d48bf/apps/web/src/components/chat/SecretRequestCard.tsx), [client helper](https://github.com/gmackie/t3code/blob/667920e7039900c2042ad7830d7068a6a94d48bf/packages/client-runtime/src/secretRequest.ts), [mobile control](https://github.com/gmackie/t3code/blob/667920e7039900c2042ad7830d7068a6a94d48bf/apps/mobile/src/components/ui/SecretTextInput.tsx), [Android control](https://github.com/gmackie/t3code/blob/667920e7039900c2042ad7830d7068a6a94d48bf/apps/mobile/src/components/ui/SecretTextInput.android.tsx), [RPC authorization](https://github.com/gmackie/t3code/blob/667920e7039900c2042ad7830d7068a6a94d48bf/apps/server/src/auth/RpcAuthorization.ts), [RPC handler](https://github.com/gmackie/t3code/blob/667920e7039900c2042ad7830d7068a6a94d48bf/apps/server/src/ws.ts).

### Storage boundary and shell fallback

The inspected `ServerSecretStore` implementation writes raw bytes into filesystem files under a directory made mode 0700; files are mode 0600. It provides atomic create and rename behavior. This implementation does not encrypt the content. Full-disk encryption or a separate deployment layer may exist, but was not established by this source audit and must not be presumed.

The `delivery: "file"` path explicitly writes a plaintext private file available to the agent's own shell for approximately 24 hours. T3's UI explains that distinction. It is appropriate only for workflows intentionally granting a local command access. It is not a no-exposure default for Runway ingestion. POSIX owner-only permissions do not isolate a file from an agent shell running as that owner.

Source: [ServerSecretStore](https://github.com/gmackie/t3code/blob/667920e7039900c2042ad7830d7068a6a94d48bf/apps/server/src/auth/ServerSecretStore.ts), [file delivery and cleanup](https://github.com/gmackie/t3code/blob/667920e7039900c2042ad7830d7068a6a94d48bf/apps/server/src/secrets/SecretRequests.ts), [privacy copy](https://github.com/gmackie/t3code/blob/667920e7039900c2042ad7830d7068a6a94d48bf/packages/client-runtime/src/secretRequest.ts).

### Existing consumers and secret providers

The exported `schedule_task` tool accepts a `secretRef` for a webhook signature. Source also contains deferred `t3_mcp_server_update`, accepting one-use refs for environment variables, headers and OAuth client secrets. Those are proven reference-consuming seams, but neither is a Runway sink. The MCP update path can select a server URL; it must not be used as a workaround for a missing fixed Runway intake consumer.

The built-in secret provider registry currently includes 1Password. Its resolver contract reads and returns actual values, and caches them for the server's lifetime until invalidated. Adding a generic Runway `read` provider there would expose an unnecessary credential-read capability and long-lived plaintext cache. Keep Runway ingestion and delegated use as dedicated capabilities, separate from that generic settings resolver. A future runtime-secret-provider integration requires its own explicit grant and lifetime design.

Sources: [MCP config consumer](https://github.com/gmackie/t3code/blob/667920e7039900c2042ad7830d7068a6a94d48bf/apps/server/src/mcp/toolkits/environment/handlers.ts), [consumer tool contract](https://github.com/gmackie/t3code/blob/667920e7039900c2042ad7830d7068a6a94d48bf/apps/server/src/mcp/toolkits/environment/tools.ts), [provider registry](https://github.com/gmackie/t3code/blob/667920e7039900c2042ad7830d7068a6a94d48bf/packages/secret-provider-definitions/src/registry.ts), [resolver](https://github.com/gmackie/t3code/blob/667920e7039900c2042ad7830d7068a6a94d48bf/packages/secret-provider-core/src/server/SecretResolver.ts).

### MCP URL elicitation support is provider dependent

The inspected Codex helper returns `cancel` for URL-mode elicitation, and Codex's adapter exits before showing a card when it receives that result. Claude's helper returns undefined for URL mode; the Claude adapter cancels unsupported requests. ACP advertises and handles URL mode only when its flavor supplies `onUrlElicitation`. Therefore, a universal T3 URL-elicitation experience does not currently exist in this snapshot.

| Surface | Current inspected behavior | Runway work required |
| --- | --- | --- |
| Codex MCP URL elicitation | Cancelled as unsupported before the ordinary approval card | Deliberate secure-origin launch, lifecycle and completion handling, then capability advertisement |
| Claude MCP URL elicitation | Cancelled when the helper cannot build an acceptance response | The same host flow, integrated with Claude's callback lifecycle |
| ACP URL elicitation | Advertised and handled only if the provider flavor supplies `onUrlElicitation` | Verify each flavor and host; no universal-support claim |
| T3 `request_secret` card | App-owned UI and authenticated RPC with one-use refs or explicitly readable files | Dedicated Runway target-bound direct handoff returning only a receipt |
| Ordinary preview browser | Agent-facing navigation, inspection and automation tools | Cannot serve as the protected capture surface without enforced exclusions |

T3's own private request card is an app-specific UI and RPC, not generic MCP form elicitation. Do not treat that existing mechanism as evidence that sensitive values may be sent through MCP form responses. The [Runway secure secret intake plan](2026-12-10-runway-secret-intake.md) records the current MCP specification requirements and Cloudflare custody path.

Sources: [Codex elicitation helper](https://github.com/gmackie/t3code/blob/667920e7039900c2042ad7830d7068a6a94d48bf/apps/server/src/provider/CodexMcpElicitation.ts), [Codex adapter](https://github.com/gmackie/t3code/blob/667920e7039900c2042ad7830d7068a6a94d48bf/apps/server/src/orchestration-v2/Adapters/CodexAdapterV2.ts), [Claude adapter](https://github.com/gmackie/t3code/blob/667920e7039900c2042ad7830d7068a6a94d48bf/apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts), [ACP adapter](https://github.com/gmackie/t3code/blob/667920e7039900c2042ad7830d7068a6a94d48bf/packages/provider-acp/src/server/adapter.ts).

## Recommended integration

### Route A: Runway-owned secure page

1. The agent asks Runway for a registered secret requirement in a registered environment. Runway resolves the target server-side and returns a non-authorizing intake ID, reference-only display data, expiry and an HTTPS secure-page URL.
2. T3 renders a card showing trusted account/environment/requirement/consumer information, requester and destination origin. The user opens the page deliberately. No token, signed upload bearer, secret or OAuth code belongs in the model-visible URL.
3. The secure page authenticates the human directly, checks ownership and current policy, and receives the value over its own protected channel. The page has no agent evaluation/snapshot interface, general iframe parent access, telemetry/session replay, cache or draft persistence. Prefer a distinct origin so the ordinary Runway console cannot inspect its DOM. Any iframe messaging carries only request ID and status and validates exact origin plus nonce.
4. Runway writes the value to Cloudflare Secrets Store and records only secret identity, target, provider observation and status. It reports `stored` only after an acknowledged/reconciled provider outcome. Verification and binding readiness remain separate states.
5. T3 observes status and returns a stable Runway secret reference/receipt to the agent. Replaying the request never returns the value. Cancellation or expiry creates no usable intake permission.

The practical fallback before MCP URL mode is fully supported is a trusted app-owned link/status card. Do not downgrade to asking for chat paste, an MCP form answer, a file upload attachment or generic preview browser automation.

### Route B: Qualified T3 native capture bridge

Keep the familiar private card, but make Runway mode explicit. The server-signed intent binds Runway issuer/origin, workspace, project, system, environment, account, logical requirement, requester, T3 host/connection/session, expiry, policy revision, and a one-time operation identifier. The card shows the target resolved from that trusted descriptor. Agent-supplied descriptions cannot substitute for target authorization.

Add a dedicated server-owned consumer such as `runway.secret.submit` that can only forward to the preconfigured Runway broker and the pending intent. Its public input contains only the intake ID and expected descriptor revision; the private capture handle is never returned to the model or accepted by general-purpose tools. The card hands it directly to the fixed consumer, and the agent receives only a receipt. It must recheck identity and target binding when redeeming. A stronger client-direct transport avoids first persisting raw values in T3's current store; if T3 retains capture briefly, its storage, encryption and cleanup must be explicitly designed and isolated from agent workspaces/processes.

Local `secretRef` and durable Runway `secretRef` are different types and issuers. Local refs are one-time transport handles. Runway refs identify stored credentials and confer no value access by themselves. An agent may inspect metadata, request a binding or a policy-bounded use operation, and observe receipts. It cannot turn possession of a reference into arbitrary credential extraction.

Current destructive `consume` deletes before forwarding; that is insufficient to promise transparent retry after a network fault. Use a defined consume/submit/acknowledge state machine or explicitly require re-entry after a known non-write. After an ambiguous provider result, keep the operation unresolved and reconcile by intake/receipt/provider identity. Do not mint duplicates or claim safe rollback from a missing HTTP response.

### Host capture policy

A “secure window” promise needs enforcement. While intake is active, deny the agent's screenshot, DOM evaluate, accessibility snapshot, clipboard-read, recording, generic preview, attachment export and debugger paths to that surface. Do not let an agent turn a normal preview tab into a capture window by setting a label. Negotiate a versioned host capability, test it, and show an unsupported route when it is unavailable.

This is an application-level privacy boundary, not protection from a compromised OS, browser extension, privileged same-user process or kernel. Clipboard history cannot be reliably erased across platforms; avoid reading it automatically and never claim universal deletion. Human reveal and screenshot behavior must have clear, tested limits. Never claim secure erasure of JavaScript strings; minimize lifetime and references instead.

If a secret was already pasted into ordinary chat, moving it afterward does not remove earlier exposure. The UX should stop forwarding it, offer rotation/replacement, and record only a redacted incident status. Do not copy the exposed value into Runway through the model in an attempt to retroactively secure it.

## Qualification tests and concrete implementation seams

Prioritize a fixed Runway consumer plus a trusted URL status card before a broad vault read driver. Relevant paths are the existing contracts, request card/client helper, `OrchestratorMcpService`, `SecretRequests`, `RpcAuthorization`, `ws.ts`, MCP environment consumer examples and provider elicitation adapters listed above. Add versioned capability advertisement so web/desktop/mobile, remote environments and different providers fail explicitly when unsupported.

Use synthetic unique canaries to verify that values are absent from conversation messages, provider prompts, MCP inputs/results, activity records, SQLite events/projections, traces, logs, crash reports, telemetry, attachments, previews, clipboard integrations and workspace checkpoints. Include errors during parsing, transport, provider write, acknowledgement, timeout and process restart. Test wrong project/thread/session, altered destination, stale policy, wrong account, expired challenge, duplicate/racing submissions, revoked grants and lost responses. Verify actual Cloudflare metadata and a scoped runtime probe before presenting usable readiness; receipt creation by itself proves no functional credential.

The user experience should show one compact progress row: requested → awaiting input or minting → storing → checking → ready, with honest blocked/unknown/expired states. The receipt should name destination, permitted use, expiry, consumers and rotation ownership, with a reference-copy action instead of a value reveal. Agents resume automatically only when the required verified state exists.

## Minimal T3 integration RFC

The names below are proposed contract names, not existing exposed tools.

```ts
// Public metadata: never authorizes submission or secret retrieval on its own.
interface RunwayIntakeDescriptor {
  schema: "runway.secure-intake-descriptor/v1";
  requestId: string;
  revision: number;
  descriptorDigest: string;
  destination: {
    registeredOriginId: string;
    workspaceId: string;
    systemId: string;
    environmentId: string;
    accountId: string;
    requirementId: string;
    expectedMappingRevision: string;
  };
  requester: { principalId: string; projectId: string; threadId: string };
  methods: ReadonlyArray<"human-paste" | "cloudflare-mint">;
  notBefore: string;
  expiresAt: string;
  policyRevision: string;
}

// Public T3 command: server resolves destination and human session itself.
interface OpenRunwayIntake {
  requestId: string;
  expectedDescriptorDigest: string;
}

// Private host/broker channel: never a model tool parameter or output.
interface CaptureSubmission {
  requestId: string;
  descriptorDigest: string;
  attemptId: string;
  rawUtf8: Uint8Array;
  // Session authentication, CSRF protection and destination-bound proof are
  // supplied by the authenticated transport, not arbitrary user JSON fields.
}

// Public result of the T3 handoff. No local value, path or redeemable handle.
type RunwayIntakeOutcome =
  | { state: "stored"; requestId: string; receiptId: string; secretReferenceId: string }
  | { state: "needs-verification"; requestId: string; receiptId: string }
  | { state: "unresolved"; requestId: string; operationId: string }
  | { state: "cancelled" | "expired" | "denied"; requestId: string }
  | { state: "blocked"; requestId: string; reason: string };
```

The authenticated broker supplies authoritative principal/account/policy context. None of those fields can be trusted merely because the client submits a correctly shaped descriptor. The native host must be registered and its protected-capture capability qualified; a caller-supplied boolean claiming `protected: true` proves nothing. Keep private authorization material out of the public descriptor and URL. An app-owned browser session is a better minimum than a bearer link copied into the transcript.

The intake receipt means storage was observed. It is not approval to deploy or proof that the credential has the desired permissions. Metadata verification, safe provider-specific probes, binding grants and flight clearance remain distinct. In particular, a successful API-token validity check cannot establish every required API permission unless the provider returns those policies or the bounded operations are separately checked.

### Concrete patch sequence

1. **Contracts and capabilities:** add destination-bound Runway intake descriptors, public outcomes, fixed origin registration and a versioned `runwaySecureIntake` capability in `packages/contracts`. Add protocol fixtures for strict unknown-field rejection and separate public/private message types. Keep generic `request_secret` unchanged for its existing consumers.
2. **Authenticated host transport:** implement a dedicated Runway service in `apps/server` and client runtime. Resolve intake descriptors from the registered Runway authority; check issuer, audience, subject, expiry, mapping/policy revision and host identity. The ordinary MCP command can open/request/status/cancel an intake only. No value getter, arbitrary destination or filesystem option.
3. **URL flow first:** add deliberate launch and completion handling for the trusted secure origin. Add Codex/Claude URL-elicitation capability and response handling only after the full client flow works; keep unsupported providers explicit. Do not silently auto-open untrusted URLs or return “accept” as evidence of storage. ACP remains capability-specific.
4. **Native capture:** add a dedicated card/surface variant in web/desktop/mobile using the same design language, but with protected routing and direct submission. Preserve exact UTF-8 bytes; do not reuse the current trimming helper. Human reveal defaults off. Disable general preview/DOM/screenshot/accessibility/debug/clipboard/recording access to this surface by the agent. Clear transient inputs on confirmed save/cancel and avoid ordinary draft persistence.
5. **Custody and recovery:** add attempt journal/status receipts without value persistence; if encrypted transient retention is necessary, isolate keys/process/owner and bound expiry. Define submission reservation, known non-write failure, ambiguous write and reconciled receipt states. Re-entry is acceptable when the host lost the only value and the broker confirms no write; blind duplicate mint/store is not.
6. **Consumer handoff:** successful capture goes straight to the fixed Runway consumer. The agent receives receipt metadata and a non-authorizing Runway reference only. Bind reference use to current principal, target and operation. Existing generic T3 `secretRef` consumers, vault `read`, files and shell commands cannot redeem the private capture handle.
7. **Qualification and rollout:** canary tests across persistence, telemetry, network failures, agent tools and native capture surfaces; wrong-host/session/destination/revision tests; provider observation and permission checks; mobile reconnect/background behavior. Enable the capability by host/version only after evidence. The Runway static prototype must remain simulated and never accept real secrets.

## Independent architecture review: required boundaries

The proposed split—reference-only planning API, port-driven custody engine, simulated UI—is sound if each layer remains explicit. The following are release-blocking conditions for a future live route, not claims that the current scaffold satisfies them:

- **Authority:** a plan or request ID never grants storage, minting, disclosure or deployment. Principal comes from verified authentication; destination, required provider policy and origin come from the registry. Recheck current revocation/expiry and target fencing before every mutation.
- **Actual minted privilege:** compare observed account, issuer, permission/resource policy and expiry to the approved request. Requested scopes alone are not evidence of what was minted. Broad credentials already exposed to a model are not made private by subsequent storage.
- **Secret-free public types:** public planning/MCP methods reject value, value-derived hash, encoded-value, file/path and arbitrary provider properties. Never pass nested provider exceptions or request objects into a public error, trace, journal or model response. Size/type validation must occur without echoing input.
- **No arbitrary validation endpoint:** user-supplied probe URLs would become a credential exfiltration capability. Use a provider-specific fixed probe with strict redirect handling and bounded response projection.
- **Concurrency and uncertainty:** a pure or in-memory engine cannot establish a durable lease, exactly-once effects or restart safety. Record an attempt before a remote call. A lost response produces an unresolved operation; it must not trigger a duplicate mint/store or a “failed” state that implies no side effect.
- **Cleanup ownership:** compensate only a newly minted token whose exact provider ID and ownership are established and whose approved operation permits cleanup. Do not revoke a pre-existing pasted token on storage error. Do not delete all similarly named tokens to recover an unknown create outcome.
- **Cancellation:** cancellation before a confirmed write is different from cancellation after storage. A cancel racing an acknowledged write cannot erase the receipt or truthfully claim nothing was stored. Define reconcile-and-retain versus authorized cleanup explicitly.
- **Runtime separation:** reference storage and binding are separate from agent credential use. A protected broker may perform bounded API operations on behalf of an agent; unrestricted shell/network injection grants the process access and needs separate policy. T3's current same-owner secret files cannot underpin a claim of isolation from that process.
- **Capture honesty:** masking and no transcript storage are useful but insufficient for a protected-window claim. Session replay, CUA screenshots, page evaluation, accessibility, extensions, clipboard history and host-level compromise are different threats. Enforce the supported app boundaries and state the remaining OS limits.
- **Live readiness:** provider adapter availability, encrypted/transient custody, actual Cloudflare receipt, metadata/permission checks, restart recovery and host capture qualification must be observed. The prototype and current engine should report missing capabilities rather than fabricate a secure-window, token, receipt, or deployment success.
