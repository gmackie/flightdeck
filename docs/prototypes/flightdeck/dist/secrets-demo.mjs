// This model contains only synthetic metadata. It has no credential intake or provider access.
const copy = value => JSON.parse(JSON.stringify(value));
const freeze = value => { Object.freeze(value); for (const item of Object.values(value)) if (item && typeof item === 'object') freeze(item); return value; };

export const SECRET_ENVIRONMENTS = freeze([
  {id: 'preview', label: 'Preview'}, {id: 'staging', label: 'Staging'}, {id: 'production', label: 'Production'},
]);
export const SECRET_REQUIREMENTS = freeze([
  {id: 'cloudflare-deploy', name: 'Cloudflare deploy', purpose: 'Publish the approved flight leg.', consumer: 'Trusted deploy executor', scope: 'Approved Cloudflare account · deployment policy', method: 'cloudflare-mint', expiry: 'Requested lifetime: 1 hour', rotation: 'New credential for each approved operation', sampleStatus: 'Setup needed'},
  {id: 'source-access', name: 'Source access', purpose: 'Resolve immutable source for the control plane.', consumer: 'Control plane Worker', scope: 'Source repository · read', method: 'protected-entry', expiry: 'Provider expiry must be observed', rotation: 'Replacement generation, then consumer check', sampleStatus: 'Reference drafted'},
  {id: 'registry-access', name: 'Registry access', purpose: 'Read the approved container image.', consumer: 'Runner host Worker', scope: 'Destination registry · pull', method: 'protected-entry', expiry: 'Demo expiry reminder: 7 days', rotation: 'Roll affected containers before retirement', sampleStatus: 'Renewal due'},
]);
export const SECRET_METHODS = freeze([
  {id: 'cloudflare-mint', label: 'Cloudflare mint and store', short: 'Cloudflare broker', detail: 'A trusted broker captures the provider response and stores it before returning a reference.'},
  {id: 'protected-entry', label: 'Protected credential entry', short: 'Protected entry', detail: 'An authenticated protected surface sends the credential directly to Runway custody. The conversation receives only status, references and receipts.'},
]);
export const SECRET_SCENARIOS = freeze([
  {id: 'normal', label: 'Normal handoff'},
  {id: 'uncertain', label: 'Storage acknowledgement lost'},
  {id: 'expired', label: 'Protected entry expires'},
  {id: 'revocation', label: 'Revocation needs reconciliation'},
]);
const PHASES = ['draft', 'requested', 'entry', 'supplied', 'uncertain', 'reconciling', 'stored', 'verified', 'revoke_pending', 'revoked', 'expired', 'cancelled'];
const contains = (items, value) => items.some(item => item.id === value);
const event = (kind, title, detail) => ({kind, title, detail});

export function createSecretIntakeDemo({environment = 'staging', requirementId = 'cloudflare-deploy', method, scenario = 'normal'} = {}) {
  if (!contains(SECRET_ENVIRONMENTS, environment) || !contains(SECRET_REQUIREMENTS, requirementId) || !contains(SECRET_SCENARIOS, scenario)) throw new RangeError('Unknown demo selection.');
  const requirement = SECRET_REQUIREMENTS.find(item => item.id === requirementId);
  method ??= requirement.method;
  if (!contains(SECRET_METHODS, method)) throw new RangeError('Unknown intake method.');
  if (method === 'cloudflare-mint' && requirementId !== 'cloudflare-deploy') throw new RangeError('Cloudflare minting is unavailable for this requirement.');
  if (scenario === 'expired') method = 'protected-entry';
  return {
    schema: 'runway.secret-intake-demo/v1', mode: 'synthetic_demo', environment, requirementId, method, scenario,
    phase: 'draft', providerConnected: false, storageConnected: false, captureBridgeConnected: false,
    canAcceptSecret: false, deployEnabled: false,
    events: [event('requirement', 'Requirement selected', `${requirement.name} · ${environment} · ${requirement.consumer}`)],
  };
}

export function secretIntakeActions(state) {
  const actions = {
    draft: [{id: 'request', label: 'Start demo'}],
    requested: state.method === 'cloudflare-mint' ? [{id: 'supply', label: 'Simulate broker mint'}] : [{id: 'open-entry', label: 'Preview protected entry'}],
    entry: state.scenario === 'expired' ? [{id: 'expire', label: 'Simulate expiry'}] : [{id: 'supply', label: 'Simulate protected submission'}],
    supplied: [{id: 'store', label: state.scenario === 'uncertain' ? 'Simulate lost acknowledgement' : 'Simulate storage receipt'}],
    uncertain: [{id: 'reconcile', label: 'Inspect reconciliation'}],
    reconciling: [{id: 'confirm-store', label: 'Simulate confirmed storage'}],
    stored: [{id: 'verify', label: 'Simulate consumer check'}],
    verified: state.scenario === 'revocation' ? [{id: 'revoke', label: 'Simulate revocation request'}] : [],
    revoke_pending: [{id: 'confirm-revoke', label: 'Simulate confirmed revocation'}],
    revoked: [], expired: [], cancelled: [],
  };
  if (!PHASES.includes(state.phase)) throw new RangeError('Unknown demo phase.');
  return copy(actions[state.phase]);
}

export function advanceSecretIntakeDemo(state, action) {
  const clean = createSecretIntakeDemo(state);
  if (!PHASES.includes(state.phase)) throw new RangeError('Unknown demo phase.');
  clean.phase = state.phase;
  clean.events = state.events.map(item => event(item.kind, item.title, item.detail));
  const cancelAllowed = ['draft', 'requested', 'entry'].includes(state.phase);
  if (action === 'cancel' && cancelAllowed) {
    clean.phase = 'cancelled';
    clean.events.push(event('cancelled', 'Request cancelled in demo', 'A new request is required to continue.'));
    return clean;
  }
  if (!secretIntakeActions(clean).some(item => item.id === action)) throw new RangeError('This action is unavailable in the current phase.');
  const changes = {
    request: ['requested', 'request', 'Request scoped in demo', 'Environment, consumer and requested lifetime are pinned.'],
    'open-entry': ['entry', 'protected-entry', 'Protected entry preview opened', 'The conversation receives no credential or one-use handoff handle.'],
    supply: ['supplied', 'handoff', clean.method === 'cloudflare-mint' ? 'Broker handoff simulated' : 'Protected handoff simulated', 'Credential contents are absent from this demo and from the agent receipt.'],
    store: clean.scenario === 'uncertain'
      ? ['uncertain', 'uncertain', 'Storage outcome is uncertain', 'Do not mint again or replay the one-use handoff. Reconcile the first operation.']
      : ['stored', 'stored', 'Storage receipt simulated', 'A metadata reference is available. Runtime access is not yet verified.'],
    reconcile: ['reconciling', 'reconcile', 'Reconciliation inspected', 'Read provider metadata and the operation receipt before deciding whether another write is safe.'],
    'confirm-store': ['stored', 'stored', 'Existing storage confirmed in demo', 'The original operation is acknowledged without replaying credential intake.'],
    verify: ['verified', 'verified', 'Consumer check simulated', 'The demo consumer passes. A live environment still needs provider evidence and deployment clearance.'],
    revoke: ['revoke_pending', 'revocation', 'Revocation requested in demo', 'New uses are blocked; provider revocation is not yet confirmed.'],
    'confirm-revoke': ['revoked', 'revoked', 'Revocation confirmed in demo', 'The simulated provider receipt permits retirement. Existing consumers still require observation.'],
    expire: ['expired', 'expired', 'Protected entry expired in demo', 'The one-use handoff is unavailable. Request a fresh protected entry.'],
  };
  const [phase, kind, title, detail] = changes[action];
  clean.phase = phase;
  clean.events.push(event(kind, title, detail));
  return clean;
}

export function secretIntakeProjection(state) {
  const clean = createSecretIntakeDemo(state);
  if (!PHASES.includes(state.phase)) throw new RangeError('Unknown demo phase.');
  const requirement = SECRET_REQUIREMENTS.find(item => item.id === clean.requirementId);
  const stored = ['stored', 'verified', 'revoke_pending', 'revoked'].includes(state.phase);
  const index = SECRET_REQUIREMENTS.indexOf(requirement);
  const environmentIndex = SECRET_ENVIRONMENTS.findIndex(item => item.id === clean.environment);
  return {
    mode: 'synthetic_demo', environment: clean.environment, requirementId: clean.requirementId, method: clean.method,
    requestId: `demo-request-${environmentIndex + 1}${index + 1}`, phase: state.phase,
    reference: stored ? `rsec_demo_${environmentIndex + 1}${index + 1}f3` : null,
    receiptId: stored ? `demo-receipt-${environmentIndex + 1}${index + 1}` : null,
    consumer: requirement.consumer, scope: requirement.scope,
    access: state.phase === 'verified' ? 'simulated_check_passed' : state.phase === 'revoked' ? 'simulated_revoked' : 'unobserved',
    newUsesAllowed: false, credentialContentsIncluded: false, liveStorageConfirmed: false, deployEnabled: false,
    handoffCapabilityIncluded: false,
  };
}

export const SECRET_PHASE_COPY = freeze({
  draft: {title: 'Prepare access for the right consumer.', body: 'Choose a supply path. Runway keeps the destination, permissions and consumer visible throughout the request.', status: 'Not connected'},
  requested: {title: 'The request has a destination.', body: 'This sample request is scoped to one environment and consumer. The credential follows a separate handoff path.', status: 'Demo request'},
  entry: {title: 'Protected entry, outside the conversation.', body: 'An authenticated protected surface sends the credential directly to the approved custody destination. The host capture bridge shown here is a design preview.', status: 'Entry preview'},
  supplied: {title: 'The handoff is ready for storage.', body: 'The broker handles the credential in the protected path. The agent waits for a receipt.', status: 'Demo handoff'},
  uncertain: {title: 'Pause. The storage result is unknown.', body: 'A response was lost. Keep this operation unresolved until provider metadata and the storage receipt establish what happened.', status: 'Reconcile first'},
  reconciling: {title: 'Find the original operation.', body: 'Inspect existing evidence before minting another token or requesting another protected submission.', status: 'Reconciling'},
  stored: {title: 'A reference is ready. Check the consumer.', body: 'The demo has a storage receipt. A separate check establishes whether the intended application can use the credential.', status: 'Demo stored'},
  verified: {title: 'The agent gets a receipt and reference.', body: 'This consumer check passes only in the demo. Real use and binding require separate authorization and observed evidence.', status: 'Demo verified'},
  revoke_pending: {title: 'New uses are blocked. Revocation is pending.', body: 'A revocation request is not confirmation. Reconcile the provider result before declaring the credential retired.', status: 'Revocation pending'},
  revoked: {title: 'The demo credential is retired.', body: 'The simulated provider receipt confirms revocation. Existing processes and in-flight work still need observation.', status: 'Demo revoked'},
  expired: {title: 'Request a fresh protected entry.', body: 'An expired handoff cannot be resumed. The agent receives an expiry status without any credential contents.', status: 'Demo expired'},
  cancelled: {title: 'This request is closed.', body: 'Nothing can resume a cancelled intake. Start a new request when the environment needs it.', status: 'Demo cancelled'},
});
