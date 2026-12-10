import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {SECRET_ENVIRONMENTS, SECRET_REQUIREMENTS, SECRET_SCENARIOS, createSecretIntakeDemo, advanceSecretIntakeDemo, secretIntakeActions, secretIntakeProjection} from '../dist/secrets-demo.mjs';

const advance = (state, ...actions) => actions.reduce((current, action) => advanceSecretIntakeDemo(current, action), state);
function assertUnconnected(state) {
  for (const flag of ['providerConnected','storageConnected','t3BridgeConnected','canAcceptSecret','deployEnabled']) assert.equal(state[flag],false,flag);
  const projection = secretIntakeProjection(state);
  for (const flag of ['newUsesAllowed','credentialContentsIncluded','liveStorageConfirmed','deployEnabled','handoffCapabilityIncluded']) assert.equal(projection[flag],false,flag);
  assert.equal(projection.mode,'synthetic_demo');
}

test('mint path separates scoped request, handoff, storage receipt and consumer check', () => {
  let state = createSecretIntakeDemo();
  for (const [action, phase] of [['request','requested'],['supply','supplied'],['store','stored'],['verify','verified']]) {
    state = advanceSecretIntakeDemo(state,action);
    assert.equal(state.phase,phase);
    assertUnconnected(state);
    assert.equal(secretIntakeProjection(state).reference !== null,['stored','verified'].includes(phase));
  }
  assert.equal(secretIntakeProjection(state).access,'simulated_check_passed');
  assert.equal(state.events.length,5);
  assert.throws(() => advanceSecretIntakeDemo(state,'store'),RangeError);
});

test('T3 path has a private entry step and returns only a Runway reference after storage', () => {
  let state = createSecretIntakeDemo({requirementId:'registry-access'});
  assert.equal(state.method,'paste');
  state = advance(state,'request','open-entry');
  assert.equal(state.phase,'entry');
  assert.equal(secretIntakeProjection(state).reference,null);
  state = advance(state,'supply','store','verify');
  assert.match(secretIntakeProjection(state).reference,/^rsec_demo_/);
  assertUnconnected(state);
});

test('unknown storage outcome blocks a repeat mint or submission and reconciles original receipt', () => {
  let state = advance(createSecretIntakeDemo({scenario:'uncertain'}),'request','supply','store');
  assert.equal(state.phase,'uncertain');
  assert.deepEqual(secretIntakeActions(state).map(item=>item.id),['reconcile']);
  for (const action of ['request','supply','store','verify','cancel']) assert.throws(()=>advanceSecretIntakeDemo(state,action),RangeError);
  assert.equal(secretIntakeProjection(state).reference,null);
  state = advance(state,'reconcile','confirm-store');
  assert.equal(state.phase,'stored');
  assert.equal(state.events.filter(item=>item.kind==='handoff').length,1);
  assertUnconnected(state);
});

test('expired and cancelled private handoffs cannot resume or yield a storage receipt', () => {
  const expired = advance(createSecretIntakeDemo({scenario:'expired'}),'request','open-entry','expire');
  assert.equal(expired.phase,'expired');
  const cancelled = advance(createSecretIntakeDemo({method:'paste'}),'request','open-entry','cancel');
  assert.equal(cancelled.phase,'cancelled');
  for (const state of [expired,cancelled]) {
    assert.deepEqual(secretIntakeActions(state),[]);
    assert.equal(secretIntakeProjection(state).reference,null);
    assert.throws(()=>advanceSecretIntakeDemo(state,'supply'),RangeError);
    assertUnconnected(state);
  }
});

test('revocation request blocks uses while retaining an unresolved provider outcome', () => {
  let state = advance(createSecretIntakeDemo({scenario:'revocation'}),'request','supply','store','verify','revoke');
  assert.equal(state.phase,'revoke_pending');
  const pending = secretIntakeProjection(state);
  assert.equal(pending.access,'unobserved');
  assert.equal(pending.newUsesAllowed,false);
  state = advance(state,'confirm-revoke');
  assert.equal(secretIntakeProjection(state).access,'simulated_revoked');
  assert.equal(secretIntakeProjection(state).reference,pending.reference);
  assertUnconnected(state);
});

test('environment references are distinct and every supported scenario remains synthetic', () => {
  const references=[];
  for (const environment of SECRET_ENVIRONMENTS) {
    for (const requirement of SECRET_REQUIREMENTS) {
      const initial = createSecretIntakeDemo({environment:environment.id,requirementId:requirement.id});
      const supplied = initial.method === 'mint' ? advance(initial,'request','supply') : advance(initial,'request','open-entry','supply');
      const final = advance(supplied,'store','verify');
      references.push(secretIntakeProjection(final).reference);
      assert.equal(secretIntakeProjection(final).environment,environment.id);
      assertUnconnected(final);
      for (const scenario of SECRET_SCENARIOS) assertUnconnected(createSecretIntakeDemo({environment:environment.id,requirementId:requirement.id,scenario:scenario.id}));
    }
  }
  assert.equal(new Set(references).size,references.length);
});

test('caller payloads and capability claims cannot enter public demo receipts', () => {
  const marker='credential-content-must-not-appear';
  const state = createSecretIntakeDemo({secretValue:marker,secretRef:marker,providerConnected:true,canAcceptSecret:true});
  assert.equal(JSON.stringify(state).includes(marker),false);
  const projection=secretIntakeProjection({...state,secretValue:marker,secretRef:marker,providerConnected:true,newUsesAllowed:true});
  assert.equal(JSON.stringify(projection).includes(marker),false);
  assert.equal(projection.newUsesAllowed,false);
  assert.equal(projection.liveStorageConfirmed,false);
  assert.throws(()=>createSecretIntakeDemo({environment:marker}),RangeError);
  assert.throws(()=>createSecretIntakeDemo({requirementId:marker}),RangeError);
  assert.throws(()=>createSecretIntakeDemo({requirementId:'source-access',method:'mint'}),RangeError);
  assert.throws(()=>createSecretIntakeDemo({scenario:marker}),RangeError);
});

test('preview cannot accept, persist, copy or send actual credentials', async () => {
  const html=await readFile(new URL('../dist/secrets.html',import.meta.url),'utf8');
  const ui=await readFile(new URL('../dist/secrets.mjs',import.meta.url),'utf8');
  assert.doesNotMatch(html+ui,/<(?:input|textarea)\b|contenteditable\s*=/i);
  assert.doesNotMatch(ui,/navigator\.clipboard|localStorage|sessionStorage|indexedDB|\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon/);
  assert.match(ui,/Real credential entry disabled/);
  assert.match(ui,/Runway handoff pending/);
  assert.match(ui,/Retry intake unavailable/);
  assert.match(ui,/aria-live|secrets-announcement/);
});

test('manifest and cockpit navigation point at the reference-only secrets workspace', async () => {
  const manifest=await readFile(new URL('../dist/manifest.mjs',import.meta.url),'utf8');
  const cockpit=await readFile(new URL('../dist/cockpit-ui.js',import.meta.url),'utf8');
  assert.match(manifest,/secrets\.html\?environment=\$\{state\.environment\}&amp;requirement=\$\{encodeURIComponent\(requirementId\)\}/);
  assert.match(cockpit,/href="\/secrets\.html"/);
  assert.doesNotMatch(manifest,/secrets\.html[^"`]*secretValue/);
});
