// Synthetic, browser-local product model. It never sends requests or authorizes execution.
export const CLEARANCE_ENVIRONMENTS = Object.freeze([
  {id: 'preview', label: 'Preview'},
  {id: 'staging', label: 'Staging'},
  {id: 'production', label: 'Production'},
]);

export const CLEARANCE_OPERATIONS = Object.freeze([
  {id: 'flight-leg', label: 'Deploy a flight leg', detail: 'Promote the pinned artifact bundle', consumer: 'Alchemy deployment executor', action: 'Deploy environment leg', icon: 'route'},
  {id: 'secret-bind', label: 'Bind a secret generation', detail: 'Advance one environment mapping', consumer: 'Environment-owned consumer', action: 'Bind generation 8', icon: 'lock'},
  {id: 'secret-intake', label: 'Provision a credential', detail: 'Mint or privately supply access', consumer: 'Runway custody broker', action: 'Provision approved credential', icon: 'key'},
  {id: 'secret-use', label: 'Use a brokered capability', detail: 'Perform one approved operation', consumer: 'Registered operation broker', action: 'Use approved capability', icon: 'shield'},
  {id: 'rollback', label: 'Restore the previous release', detail: 'Evaluate a separate recovery plan', consumer: 'Alchemy recovery executor', action: 'Restore approved release', icon: 'history'},
]);

export const CLEARANCE_REQUIREMENTS = Object.freeze([
  {id: 'cloudflare-deploy', label: 'Cloudflare deployment access'},
  {id: 'source-access', label: 'Source repository access'},
  {id: 'registry-access', label: 'Private package registry'},
]);

export const CLEARANCE_SCENARIOS = Object.freeze([
  {id: 'automatic', label: 'Automatic policy clearance', mode: 'automatic'},
  {id: 'manual', label: 'Two eligible reviewers', mode: 'manual'},
  {id: 'verify-failed', label: 'Review approved, Verify failed', mode: 'manual'},
  {id: 'denied', label: 'Policy denies the operation', mode: 'automatic'},
  {id: 'inputs-changed', label: 'Inputs change after approval', mode: 'automatic'},
  {id: 'policy-changed', label: 'Policy changes after approval', mode: 'automatic'},
  {id: 'expired', label: 'Clearance expires before use', mode: 'automatic'},
  {id: 'revoked', label: 'Approval revoked before use', mode: 'automatic'},
  {id: 'outage', label: 'Approval service unavailable', mode: 'automatic'},
  {id: 'authorization-denied', label: 'Dispatch authorization denied', mode: 'automatic'},
]);

export const CLEARANCE_REVIEWERS = Object.freeze([
  {id: 'alex', label: 'Alex · Platform owners', group: 'Platform owners', eligible: true},
  {id: 'sam', label: 'Sam · Release operators', group: 'Release operators', eligible: true},
  {id: 'requester', label: 'Build agent · Requester', group: 'Application agents', eligible: false},
  {id: 'jordan', label: 'Jordan · Unrelated group', group: 'Analytics', eligible: false},
]);

const choose = (values, id, fallback) => {
  const value = id ?? fallback;
  if (!values.some(item => item.id === value)) throw new RangeError('Unsupported demo selection.');
  return value;
};
const event = (state, kind, title, detail) => state.events.push({sequence: state.events.length + 1, kind, title, detail, at: state.now});
const currentSubject = state => `demo:${state.environment}:${state.operationId}:${state.requirementId}:target-${state.targetRevision}:policy-${state.policyRevision}:evidence-${state.evidenceRevision}`;
const isFresh = state => state.request && state.request.subject === currentSubject(state) && state.now < state.request.expiresAt;
const terminal = state => ['consumed', 'cancelled', 'denied', 'expired', 'revoked', 'stale'].includes(state.status);

export function createClearanceDemo(options = {}) {
  const scenario = choose(CLEARANCE_SCENARIOS, options.scenario, 'manual');
  return {
    schema: 'runway.clearance-demo/v1', mode: 'synthetic_demo',
    environment: choose(CLEARANCE_ENVIRONMENTS, options.environment, 'staging'),
    operationId: choose(CLEARANCE_OPERATIONS, options.operationId, 'flight-leg'),
    requirementId: choose(CLEARANCE_REQUIREMENTS, options.requirementId, 'cloudflare-deploy'),
    scenario, reviewMode: CLEARANCE_SCENARIOS.find(item => item.id === scenario).mode,
    status: 'draft', now: 0, targetRevision: 7, policyRevision: 12, evidenceRevision: 4,
    verify: scenario === 'verify-failed' ? 'fail' : 'pass',
    authorization: scenario === 'authorization-denied' ? 'deny' : 'pass',
    authorityAvailable: scenario !== 'outage',
    request: null, requestCount: 0, submitAttempts: 0, reviews: [], decision: null,
    liveConnected: false, dispatchEnabled: false, credentialContentsIncluded: false,
    events: [{sequence: 1, at: 0, kind: 'draft', title: 'Exact operation selected', detail: 'Synthetic inputs only. No request has been sent to OpenApproval.'}],
  };
}

function evaluate(state) {
  if (!state.authorityAvailable) {
    state.status = 'unavailable';
    event(state, 'authority.unavailable', 'Approval authority unavailable', 'Keep this request identity. A cached approval cannot admit a new operation.');
    return;
  }
  if (state.scenario === 'denied') {
    state.status = 'denied';
    state.decision = {id: `${state.request.id}:decision`, mode: 'automatic', outcome: 'denied', subject: state.request.subject, policyRevision: state.policyRevision, issuedAt: state.now, expiresAt: state.request.expiresAt, consumedAt: null};
    event(state, 'decision.denied', 'Policy denied the request', 'The example scope exceeds this environment policy. Human review cannot override this denial.');
  } else if (state.reviewMode === 'automatic' || state.reviews.length === 2) {
    state.decision = {id: `${state.request.id}:decision`, mode: state.reviewMode, outcome: 'approved', subject: state.request.subject, policyRevision: state.policyRevision, issuedAt: state.now, expiresAt: state.request.expiresAt, consumedAt: null};
    state.status = state.verify === 'pass' && state.authorization === 'pass' ? 'approved' : 'blocked';
    event(state, 'decision.approved', state.reviewMode === 'automatic' ? 'Automatic decision recorded' : 'Manual quorum satisfied', 'OpenApproval records the subject, policy, evidence and decision path. Runway still checks independent admission requirements.');
  } else {
    state.status = 'pending';
    event(state, 'review.pending', 'Waiting for eligible reviewers', 'Two distinct reviewers from the allowed groups must review this exact operation.');
  }
}

export function advanceClearanceDemo(previous, action, options = {}) {
  const state = structuredClone(previous);
  const refuse = () => { throw new RangeError('This demo transition is not available.'); };
  if (terminal(state)) refuse();
  state.now += 1;
  if (action === 'submit') {
    if (!['draft', 'pending', 'unavailable'].includes(state.status)) refuse();
    state.submitAttempts += 1;
    if (!state.request) {
      state.requestCount += 1;
      state.request = {id: `oa_demo_${state.environment}_${state.operationId}_${state.requirementId}_${state.requestCount}`, subject: currentSubject(state), createdAt: state.now, expiresAt: state.now + 900};
      event(state, 'request.created', 'Request registered', 'One synthetic request identity follows this operation through evaluation and pending retries.');
    } else {
      if (!isFresh(state)) refuse();
      event(state, 'request.resumed', 'Original request resumed', 'No duplicate request or decision was created by retrying a pending submission.');
    }
    evaluate(state);
  } else if (action === 'review' || action === 'reject') {
    if (state.status !== 'pending' || state.reviewMode !== 'manual' || !isFresh(state)) refuse();
    const reviewer = CLEARANCE_REVIEWERS.find(item => item.id === options.reviewer);
    if (!reviewer) refuse();
    if (reviewer.id === 'requester' || !reviewer.eligible) {
      event(state, 'review.refused', 'Review refused', reviewer.id === 'requester' ? 'The requester cannot satisfy its own manual review requirement.' : 'This principal is outside the eligible approval groups.');
    } else if (state.reviews.some(review => review.id === reviewer.id)) {
      event(state, 'review.duplicate', 'Existing review retained', 'The same reviewer counts once. A distinct eligible reviewer is still required.');
    } else if (action === 'reject') {
      state.status = 'denied';
      state.decision = {id: `${state.request.id}:decision`, mode: 'manual', outcome: 'denied', subject: state.request.subject, policyRevision: state.policyRevision, issuedAt: state.now, expiresAt: state.request.expiresAt, consumedAt: null};
      event(state, 'decision.denied', 'Reviewer rejected the request', `${reviewer.label} rejected this exact operation. Resubmission cannot turn this decision into approval.`);
    } else {
      state.reviews.push({id: reviewer.id, group: reviewer.group, subject: state.request.subject, at: state.now});
      event(state, 'review.approved', 'Eligible review recorded', `${reviewer.label} approved this exact subject. ${state.reviews.length} of 2 required reviews are present.`);
      if (state.reviews.length === 2) evaluate(state);
    }
  } else if (action === 'cancel') {
    if (!['draft', 'pending', 'unavailable'].includes(state.status)) refuse();
    state.status = 'cancelled';
    event(state, 'request.cancelled', 'Request cancelled', 'The demo request is closed. Cancellation is separate from undoing an operation that already started.');
  } else if (action === 'recover') {
    if (state.status !== 'unavailable') refuse();
    state.authorityAvailable = true;
    event(state, 'authority.recovered', 'Authority reachable again', 'Retry the original request to resolve current state before continuing.');
  } else if (action === 'change-inputs' || action === 'change-policy' || action === 'refresh-evidence') {
    if (!state.request) refuse();
    if (action === 'change-inputs') state.targetRevision += 1;
    if (action === 'change-policy') state.policyRevision += 1;
    if (action === 'refresh-evidence') {state.verify = 'pass'; state.evidenceRevision += 1;}
    state.status = 'stale';
    event(state, 'subject.stale', 'The reviewed subject changed', 'The historical decision remains auditable. The changed inputs require a fresh request and current evidence.');
  } else if (action === 'expire') {
    if (!state.request) refuse();
    state.now = state.request.expiresAt;
    state.status = 'expired';
    event(state, 'request.expired', 'Clearance window expired', 'No new use is allowed. Expiry does not claim that a provider credential was revoked.');
  } else if (action === 'revoke') {
    if (!state.decision || state.decision.outcome !== 'approved') refuse();
    state.status = 'revoked';
    event(state, 'decision.revoked', 'Approval revoked', 'Future admission is blocked. This does not roll back past effects or revoke a stored credential.');
  } else if (action === 'simulate-consume') {
    if (state.status !== 'approved' || !state.authorityAvailable || !isFresh(state) || state.verify !== 'pass' || state.authorization !== 'pass' || state.decision?.outcome !== 'approved' || state.decision.subject !== currentSubject(state) || state.decision.consumedAt !== null) refuse();
    state.status = 'consumed';
    state.decision.consumedAt = state.now;
    event(state, 'clearance.consumed', 'One simulated admission recorded', 'The demo consumed the exact clearance once. Live dispatch remains disabled and no operation was executed.');
  } else refuse();
  return state;
}

export function clearanceProjection(state) {
  const decision = state.decision;
  return {
    mode: 'synthetic_demo', status: state.status, environment: state.environment, operationId: state.operationId, requirementId: state.requirementId,
    subject: currentSubject(state), reviewedSubject: state.request?.subject ?? null,
    requestId: state.request?.id ?? null, requestCount: state.requestCount, submitAttempts: state.submitAttempts,
    reviewMode: state.reviewMode, reviewCount: state.reviews.length, requiredReviews: state.reviewMode === 'manual' ? 2 : 0,
    policy: `runway-${state.environment}-policy@${state.policyRevision}`,
    target: `environment-profile@${state.targetRevision}`, evidence: `verify-evidence@${state.evidenceRevision}`,
    decisionId: decision?.id ?? null, decisionOutcome: decision?.outcome ?? null,
    expiresInSeconds: state.request ? Math.max(0, state.request.expiresAt - state.now) : null,
    canSimulateAdmission: state.status === 'approved' && isFresh(state) && state.authorityAvailable && state.verify === 'pass' && state.authorization === 'pass' && decision?.outcome === 'approved' && decision.subject === currentSubject(state) && decision.consumedAt === null,
    liveConnected: false, dispatchEnabled: false, operationExecuted: false, credentialContentsIncluded: false,
  };
}

export function clearanceActions(state) {
  if (state.status === 'draft') return [{id: 'submit', label: 'Simulate clearance request'}];
  if (state.status === 'pending') return [{id: 'submit', label: 'Retry pending submission'}];
  if (state.status === 'unavailable') return state.authorityAvailable ? [{id: 'submit', label: 'Resume original request'}] : [{id: 'recover', label: 'Simulate service recovery'}];
  if (state.status === 'blocked') return state.verify !== 'pass' ? [{id: 'refresh-evidence', label: 'Simulate corrected evidence'}] : [];
  if (state.status !== 'approved') return [];
  const scenarioAction = {
    'inputs-changed': {id: 'change-inputs', label: 'Simulate changed inputs'},
    'policy-changed': {id: 'change-policy', label: 'Simulate changed policy'},
    expired: {id: 'expire', label: 'Advance past expiry'},
    revoked: {id: 'revoke', label: 'Simulate approval revocation'},
  }[state.scenario];
  return [scenarioAction ?? {id: 'simulate-consume', label: 'Simulate admission check'}];
}

export const CLEARANCE_STATUS = Object.freeze({
  draft: {label: 'Ready to request', title: 'A clear request for one exact operation.', detail: 'OpenApproval evaluates the pinned policy and evidence. Both automatic and manual paths return an auditable decision.', tone: ''},
  pending: {label: 'Awaiting review', title: 'The request is waiting on people.', detail: 'A pending result is retryable with the same request identity. The task can wait without creating another approval or restarting the flight.', tone: 'amber'},
  approved: {label: 'Demo clearance granted', title: 'The decision is recorded.', detail: 'Current subject, Verify evidence, authorization and target ownership are checked again at admission. Approval alone does not execute this operation.', tone: 'blue'},
  blocked: {label: 'Admission blocked', title: 'Approval is one part of clearance.', detail: 'A human or policy approval cannot replace passing Verify evidence or current Gatekeeper authorization.', tone: 'amber'},
  denied: {label: 'Request denied', title: 'This operation was not approved.', detail: 'The denial stays in the audit record. Correct the request or follow a separately authorized exception policy before requesting again.', tone: 'red'},
  unavailable: {label: 'Authority unavailable', title: 'Keep the original request.', detail: 'The current authority state is unavailable. Runway waits and reconciles without duplicate submission or cached-approval dispatch.', tone: 'amber'},
  stale: {label: 'Fresh clearance needed', title: 'The operation no longer matches its review.', detail: 'A changed target, policy or evidence revision needs a fresh request. The prior receipt remains visible as history.', tone: 'amber'},
  expired: {label: 'Clearance expired', title: 'The decision window has closed.', detail: 'Request current evidence and a new clearance before another use. Expiry is separate from provider credential revocation.', tone: 'amber'},
  revoked: {label: 'Approval revoked', title: 'Future admission is blocked.', detail: 'The approval has been revoked in this simulation. Past effects and stored credentials have their own recovery and revocation processes.', tone: 'red'},
  cancelled: {label: 'Request cancelled', title: 'This request is closed.', detail: 'No further reviews or retries can resume it. The cancellation remains part of the audit history.', tone: ''},
  consumed: {label: 'Demo clearance consumed', title: 'One clearance, one admission.', detail: 'The simulation consumed the clearance once. A second admission is refused. No live deployment or credential operation occurred.', tone: 'blue'},
});
