import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {CLEARANCE_ENVIRONMENTS, CLEARANCE_OPERATIONS, CLEARANCE_REQUIREMENTS, CLEARANCE_SCENARIOS, createClearanceDemo, advanceClearanceDemo, clearanceProjection, clearanceActions} from '../dist/clearance-demo.mjs';

const step = (state, action, reviewer) => advanceClearanceDemo(state, action, {reviewer});
const submit = options => step(createClearanceDemo(options), 'submit');
function approveBoth(state) {return step(step(state, 'review', 'alex'), 'review', 'sam');}
function assertSynthetic(state) {
  const view = clearanceProjection(state);
  assert.equal(view.mode, 'synthetic_demo');
  for (const flag of ['liveConnected', 'dispatchEnabled', 'operationExecuted', 'credentialContentsIncluded']) assert.equal(view[flag], false, flag);
}

test('automatic clearance records a policy decision and allows one simulated admission', () => {
  let state = submit({scenario: 'automatic'});
  assert.equal(state.status, 'approved');
  assert.equal(state.reviewMode, 'automatic');
  assert.equal(state.reviews.length, 0);
  assert.equal(state.decision.subject, clearanceProjection(state).subject);
  assert.equal(state.decision.policyRevision, state.policyRevision);
  assert.equal(clearanceProjection(state).canSimulateAdmission, true);
  state = step(state, 'simulate-consume');
  assert.equal(state.status, 'consumed');
  assert.equal(state.events.filter(item => item.kind === 'clearance.consumed').length, 1);
  for (const action of ['simulate-consume', 'submit', 'review', 'revoke']) assert.throws(() => step(state, action, 'alex'), RangeError);
  assertSynthetic(state);
});

test('pending submission retries keep the original request and retain eligible reviews', () => {
  let state = submit({scenario: 'manual'});
  const id = state.request.id, subject = state.request.subject;
  state = step(state, 'review', 'alex');
  for (let i = 0; i < 4; i++) state = step(state, 'submit');
  assert.equal(state.status, 'pending');
  assert.equal(state.request.id, id);
  assert.equal(state.request.subject, subject);
  assert.equal(state.requestCount, 1);
  assert.equal(state.submitAttempts, 5);
  assert.equal(state.reviews.length, 1);
  assert.equal(state.events.filter(item => item.kind === 'request.created').length, 1);
  assert.equal(state.decision, null);
  state = step(state, 'review', 'sam');
  assert.equal(state.status, 'approved');
  assert.equal(state.decision.mode, 'manual');
  assertSynthetic(state);
});

test('self approval, ineligible groups and duplicate reviewers do not satisfy quorum', () => {
  let state = submit({scenario: 'manual'});
  state = step(state, 'review', 'requester');
  state = step(state, 'review', 'jordan');
  assert.equal(state.reviews.length, 0);
  state = step(step(state, 'review', 'alex'), 'review', 'alex');
  assert.equal(state.reviews.length, 1);
  assert.equal(state.status, 'pending');
  assert.throws(() => step(state, 'simulate-consume'), RangeError);
  assert.equal(state.events.filter(item => item.kind === 'review.refused').length, 2);
  assert.equal(state.events.filter(item => item.kind === 'review.duplicate').length, 1);
  state = step(state, 'review', 'sam');
  assert.equal(state.status, 'approved');
});

test('manual approval cannot override failed Verify evidence; corrected evidence changes the subject', () => {
  let state = approveBoth(submit({scenario: 'verify-failed'}));
  assert.equal(state.decision.outcome, 'approved');
  assert.equal(state.status, 'blocked');
  assert.equal(clearanceProjection(state).canSimulateAdmission, false);
  assert.throws(() => step(state, 'simulate-consume'), RangeError);
  const original = state.decision.subject;
  state = step(state, 'refresh-evidence');
  assert.equal(state.verify, 'pass');
  assert.equal(state.status, 'stale');
  assert.equal(state.decision.subject, original);
  assert.notEqual(clearanceProjection(state).subject, original);
  assert.throws(() => step(state, 'submit'), RangeError);
  assertSynthetic(state);
});

test('Gatekeeper denial blocks admission despite an automatic approval', () => {
  const state = submit({scenario: 'authorization-denied'});
  assert.equal(state.decision.outcome, 'approved');
  assert.equal(state.status, 'blocked');
  assert.equal(clearanceProjection(state).canSimulateAdmission, false);
  assert.throws(() => step(state, 'simulate-consume'), RangeError);
  assertSynthetic(state);
});

test('input and policy changes preserve history while invalidating the reviewed subject', () => {
  for (const [scenario, action] of [['inputs-changed', 'change-inputs'], ['policy-changed', 'change-policy']]) {
    let state = submit({scenario});
    const reviewed = structuredClone(state.decision);
    state = step(state, action);
    assert.equal(state.status, 'stale');
    assert.deepEqual(state.decision, reviewed);
    assert.notEqual(clearanceProjection(state).subject, state.decision.subject);
    assert.equal(clearanceProjection(state).canSimulateAdmission, false);
    for (const retry of ['submit', 'simulate-consume', 'review']) assert.throws(() => step(state, retry, 'alex'), RangeError);
    assertSynthetic(state);
  }
});

test('expiry and revocation remain distinct and prevent fresh admission', () => {
  const expired = step(submit({scenario: 'expired'}), 'expire');
  const revoked = step(submit({scenario: 'revoked'}), 'revoke');
  assert.equal(expired.status, 'expired');
  assert.equal(expired.now, expired.request.expiresAt);
  assert.equal(revoked.status, 'revoked');
  assert.ok(revoked.now < revoked.request.expiresAt);
  assert.match(expired.events.at(-1).detail, /does not claim.*credential was revoked/);
  assert.match(revoked.events.at(-1).detail, /does not.*revoke a stored credential/);
  for (const state of [expired, revoked]) {
    assert.equal(clearanceProjection(state).canSimulateAdmission, false);
    assert.throws(() => step(state, 'simulate-consume'), RangeError);
    assertSynthetic(state);
  }
});

test('outage recovery resumes the existing request and never grants cached approval', () => {
  let state = submit({scenario: 'outage'});
  const requestId = state.request.id;
  assert.equal(state.status, 'unavailable');
  assert.equal(state.decision, null);
  assert.throws(() => step(state, 'simulate-consume'), RangeError);
  state = step(state, 'submit');
  assert.equal(state.status, 'unavailable');
  state = step(state, 'recover');
  assert.equal(state.status, 'unavailable');
  state = step(state, 'submit');
  assert.equal(state.status, 'approved');
  assert.equal(state.request.id, requestId);
  assert.equal(state.requestCount, 1);
  assert.equal(state.events.filter(item => item.kind === 'request.created').length, 1);
  assertSynthetic(state);
});

test('policy and eligible human denial are terminal and cannot be bypassed by a retry', () => {
  const policy = submit({scenario: 'denied'});
  const manual = step(submit({scenario: 'manual'}), 'reject', 'alex');
  for (const state of [policy, manual]) {
    assert.equal(state.status, 'denied');
    assert.equal(state.decision.outcome, 'denied');
    for (const action of ['submit', 'review', 'simulate-consume']) assert.throws(() => step(state, action, 'sam'), RangeError);
    assertSynthetic(state);
  }
});

test('cancellation closes the pending request without implying deployment rollback', () => {
  const state = step(submit({scenario: 'manual'}), 'cancel');
  assert.equal(state.status, 'cancelled');
  assert.equal(state.decision, null);
  assert.deepEqual(clearanceActions(state), []);
  assert.throws(() => step(state, 'submit'), RangeError);
  assert.throws(() => step(state, 'review', 'alex'), RangeError);
  assertSynthetic(state);
});

test('authority staleness and late expiry are checked again at simulated admission', () => {
  const state = submit({scenario: 'automatic'});
  const unavailable = {...state, authorityAvailable: false};
  const stale = {...state, targetRevision: state.targetRevision + 1};
  const late = {...state, now: state.request.expiresAt};
  for (const modified of [unavailable, stale, late]) {
    assert.equal(clearanceProjection(modified).canSimulateAdmission, false);
    assert.throws(() => step(modified, 'simulate-consume'), RangeError);
    assertSynthetic(modified);
  }
});

test('operation, environment and logical requirement are distinct request subjects', () => {
  const subjects = new Set(), requests = new Set();
  for (const environment of CLEARANCE_ENVIRONMENTS) for (const operation of CLEARANCE_OPERATIONS) for (const requirement of CLEARANCE_REQUIREMENTS) {
    const state = submit({environment:environment.id,operationId:operation.id,requirementId:requirement.id,scenario:'automatic'});
    subjects.add(state.request.subject);requests.add(state.request.id);
    assertSynthetic(state);
  }
  const expected = CLEARANCE_ENVIRONMENTS.length * CLEARANCE_OPERATIONS.length * CLEARANCE_REQUIREMENTS.length;
  assert.equal(subjects.size, expected);assert.equal(requests.size, expected);
  for (const scenario of CLEARANCE_SCENARIOS) assertSynthetic(createClearanceDemo({scenario:scenario.id}));
});

test('caller content and claimed live capability do not enter the demo projection', () => {
  const marker='credential-value-must-not-appear';
  const state=createClearanceDemo({secretValue:marker,approved:true,dispatchEnabled:true});
  assert.equal(JSON.stringify(state).includes(marker),false);
  const projection=clearanceProjection({...state,secretValue:marker,dispatchEnabled:true,operationExecuted:true});
  assert.equal(JSON.stringify(projection).includes(marker),false);
  assert.equal(projection.dispatchEnabled,false);assert.equal(projection.operationExecuted,false);
  for (const key of ['scenario','operationId','environment','requirementId']) assert.throws(()=>createClearanceDemo({[key]:marker}),RangeError);
});

test('UI has only a local request handoff and cannot collect values or send approvals', async () => {
  const ui=await readFile(new URL('../dist/clearances.mjs',import.meta.url),'utf8');
  const html=await readFile(new URL('../dist/clearances.html',import.meta.url),'utf8');
  const model=await readFile(new URL('../dist/clearance-demo.mjs',import.meta.url),'utf8');
  assert.doesNotMatch(ui+html,/<(?:input|textarea)\b|contenteditable\s*=/i);
  assert.doesNotMatch(ui+model,/navigator\.clipboard|localStorage|sessionStorage|indexedDB|\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon/);
  assert.match(ui,/href="#approval-request"/);
  assert.match(ui,/OpenApproval and the executor are not connected/);
  assert.match(ui,/<button class="button" disabled/);
  assert.match(html,/aria-live="polite"/);
});

test('flight, secret and architecture views link to contextual clearance gates', async () => {
  const [cockpit,manifest,secrets,platform]=await Promise.all(['cockpit-ui.js','manifest.mjs','secrets.mjs','platform-ui.mjs'].map(name=>readFile(new URL(`../dist/${name}`,import.meta.url),'utf8')));
  assert.match(cockpit,/href="\/clearances\.html"/);
  assert.match(manifest,/clearances\.html\?environment=\$\{state\.environment\}&amp;operation=flight-leg/);
  assert.match(manifest,/clearances\.html\?environment=\$\{state\.environment\}&amp;operation=secret-bind&amp;requirement=/);
  assert.match(secrets,/clearances\.html\?environment=\$\{state\.environment\}&amp;operation=secret-intake&amp;requirement=\$\{state\.requirementId\}/);
  assert.match(platform,/href="clearances\.html"/);
});
