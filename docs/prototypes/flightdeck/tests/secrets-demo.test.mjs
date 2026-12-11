import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {SECRET_ENVIRONMENTS, SECRET_REQUIREMENTS, SECRET_METHODS, SECRET_SCENARIOS, createSecretIntakeDemo, advanceSecretIntakeDemo, secretIntakeActions, secretIntakeProjection} from '../dist/secrets-demo.mjs';

const advance = (state, ...actions) => actions.reduce((current, action) => advanceSecretIntakeDemo(current, action), state);
function assertUnconnected(state) {
  for (const flag of ['providerConnected','storageConnected','captureBridgeConnected','canAcceptSecret','deployEnabled']) assert.equal(state[flag],false,flag);
  const projection = secretIntakeProjection(state);
  for (const flag of ['newUsesAllowed','credentialContentsIncluded','liveStorageConfirmed','deployEnabled','handoffCapabilityIncluded']) assert.equal(projection[flag],false,flag);
  assert.equal(projection.mode,'synthetic_demo');
}

test('mint path separates scoped request, handoff, storage receipt and consumer check', () => {
  let state = createSecretIntakeDemo();
  assert.equal(state.method,'cloudflare-mint');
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

test('protected entry requires its separate capture step and returns only a reference and receipt after storage', () => {
  let state = createSecretIntakeDemo({requirementId:'registry-access'});
  assert.equal(state.method,'protected-entry');
  state = advance(state,'request');
  assert.deepEqual(secretIntakeActions(state).map(item=>item.id),['open-entry']);
  assert.throws(()=>advanceSecretIntakeDemo(state,'supply'),RangeError);
  state = advance(state,'open-entry');
  assert.equal(state.phase,'entry');
  assert.equal(secretIntakeProjection(state).reference,null);
  state = advance(state,'supply','store','verify');
  assert.match(secretIntakeProjection(state).reference,/^rsec_demo_/);
  assert.match(secretIntakeProjection(state).receiptId,/^demo-receipt-/);
  assert.equal(secretIntakeProjection(state).newUsesAllowed,false);
  assertUnconnected(state);
});

test('provider mint and protected entry are distinct methods with no named-host requirement', () => {
  assert.deepEqual(SECRET_METHODS.map(item=>item.id),['cloudflare-mint','protected-entry']);
  const minted = advance(createSecretIntakeDemo({method:'cloudflare-mint'}),'request');
  assert.deepEqual(secretIntakeActions(minted).map(item=>item.id),['supply']);
  assert.throws(()=>advanceSecretIntakeDemo(minted,'open-entry'),RangeError);
  for (const requirement of SECRET_REQUIREMENTS) {
    const state = createSecretIntakeDemo({requirementId:requirement.id,method:'protected-entry'});
    assert.equal(state.method,'protected-entry');
    assert.equal(state.captureBridgeConnected,false);
    assertUnconnected(state);
  }
  for (const method of ['t3-private','paste','mint']) assert.throws(()=>createSecretIntakeDemo({method}),RangeError);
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

test('expired and cancelled protected handoffs cannot resume or yield a storage receipt', () => {
  const expired = advance(createSecretIntakeDemo({scenario:'expired'}),'request','open-entry','expire');
  assert.equal(expired.phase,'expired');
  const cancelled = advance(createSecretIntakeDemo({method:'protected-entry'}),'request','open-entry','cancel');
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
      const supplied = initial.method === 'cloudflare-mint' ? advance(initial,'request','supply') : advance(initial,'request','open-entry','supply');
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
  assert.throws(()=>createSecretIntakeDemo({requirementId:'source-access',method:'cloudflare-mint'}),RangeError);
  assert.throws(()=>createSecretIntakeDemo({scenario:marker}),RangeError);
});

test('protected capture handles and supplied values never enter model-facing state or receipts', () => {
  const marker='synthetic-private-content-must-not-enter-context';
  let state = createSecretIntakeDemo({method:'protected-entry',secretValue:marker,captureHandle:marker,hostSession:marker,captureBridgeConnected:true});
  for (const action of ['request','open-entry','supply','store','verify']) {
    state = advanceSecretIntakeDemo({...state,secretValue:marker,captureHandle:marker,captureBridgeConnected:true},action);
    const projection = secretIntakeProjection({...state,secretValue:marker,captureHandle:marker});
    assert.equal(JSON.stringify(state).includes(marker),false);
    assert.equal(JSON.stringify(projection).includes(marker),false);
    assertUnconnected(state);
  }
});

test('preview cannot accept, persist, copy or send actual credentials', async () => {
  const html=await readFile(new URL('../dist/secrets.html',import.meta.url),'utf8');
  const ui=await readFile(new URL('../dist/secrets.mjs',import.meta.url),'utf8');
  assert.doesNotMatch(html+ui,/<(?:input|textarea)\b|contenteditable\s*=/i);
  assert.doesNotMatch(ui,/navigator\.clipboard|localStorage|sessionStorage|indexedDB|\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon/);
  assert.match(ui,/Real credential entry disabled/);
  assert.match(ui,/Runway handoff pending/);
  assert.match(ui,/Host capture bridge/);
  assert.match(ui,/Protected entry surface/);
  assert.doesNotMatch(html+ui,/\bT3\b|t3-private|t3Bridge|Capability available/i);
  assert.match(ui,/Retry intake unavailable/);
  assert.match(ui,/aria-live|secrets-announcement/);
});

test('current navigation offers the host-independent protected intake contract', async () => {
  const ui=await readFile(new URL('../dist/secrets.mjs',import.meta.url),'utf8');
  const architecture=await readFile(new URL('../dist/platform-ui.mjs',import.meta.url),'utf8');
  const readme=await readFile(new URL('../README.md',import.meta.url),'utf8');
  for (const source of [ui,architecture,readme]) {
    assert.match(source,/2026-12-10-runway-protected-credential-intake\.md/);
    assert.doesNotMatch(source,/2026-12-10-runway-t3-secret-intake\.md|\bT3\b/);
  }
});

test('manifest and cockpit navigation point at the reference-only secrets workspace', async () => {
  const manifest=await readFile(new URL('../dist/manifest.mjs',import.meta.url),'utf8');
  const cockpit=await readFile(new URL('../dist/cockpit-ui.js',import.meta.url),'utf8');
  assert.match(manifest,/secrets\.html\?environment=\$\{state\.environment\}&amp;requirement=\$\{encodeURIComponent\(requirementId\)\}/);
  assert.match(cockpit,/href="\/secrets\.html"/);
  assert.doesNotMatch(manifest,/secrets\.html[^"`]*secretValue/);
});
