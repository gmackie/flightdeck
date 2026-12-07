'use strict';
const assert = require('node:assert/strict');
const Store = require('../dist/release-store.js');
let passed = 0;
function test(name, run) { run(); passed++; console.log('PASS ' + name); }

test('seeded releases expose distinct current decisions', () => {
  const s = new Store();
  assert.equal(s.catalog().length, 8);
  assert.equal(s.get('production').snapshot.rollout.desired, 25);
  assert.equal(s.get('production').decision.verdict, 'pending');
  assert.equal(s.get('beta').decision.verdict, 'inconclusive');
  assert.equal(s.get('staging').decision.verdict, 'pass');
  assert.equal(s.get('staging').snapshot.rollout.observed, 100);
  assert.equal(s.command('staging', 'recover').ok, false);
});

test('fresh stage must qualify and next stage gets a new window', () => {
  const s = new Store();
  assert.equal(s.command('production','advance').ok, false);
  s.tick(60);
  assert.equal(s.get('production').decision.canAdvance, true);
  assert.equal(s.command('production','advance',{target:100}).ok, false);
  assert.equal(s.command('production','advance').ok, true);
  const r = s.get('production');
  assert.equal(r.snapshot.rollout.desired, 50);
  assert.equal(r.snapshot.rollout.window.requests, 0);
  assert.equal(r.decision.canAdvance, false);
});

test('holding expansion keeps observation and request collection running', () => {
  const s = new Store();
  const before = s.get('production').snapshot.rollout.window;
  assert.equal(s.command('production','hold').ok, true);
  s.tick(12);
  const after = s.get('production');
  assert.equal(after.decision.canResume, true);
  assert.equal(after.decision.canAdvance, false);
  assert.ok(after.snapshot.rollout.window.elapsed > before.elapsed);
  assert.ok(after.snapshot.rollout.window.requests > before.requests);
  assert.equal(s.command('production','resume').ok, true);
});

test('stale source freezes metric evidence, ages honestly and blocks advancement', () => {
  const s = new Store();
  s.tick(60);
  s.setSourceMode('production','stale');
  const before = s.get('production');
  s.tick(30);
  const after = s.get('production');
  assert.deepEqual(after.checks.map(c => c.value), before.checks.map(c => c.value));
  assert.deepEqual(after.snapshot.rollout.series, before.snapshot.rollout.series);
  assert.equal(after.freshnessSeconds, before.freshnessSeconds + 30);
  assert.equal(after.decision.verdict, 'inconclusive');
  assert.equal(s.command('production','advance').ok, false);
  s.setSourceMode('production','live');
  assert.equal(s.get('production').decision.canAdvance, true);
});

test('low traffic cannot pass through a qualified underlying engine gate', () => {
  const s = new Store();
  s.tick(80);
  s.setSourceMode('production','low');
  s.tick(60);
  const r = s.get('production');
  assert.equal(r.snapshot.rollout.window.requests, 180);
  assert.equal(r.snapshot.rollout.window.tenants, 6);
  assert.equal(r.decision.verdict, 'inconclusive');
  assert.ok(r.checks.every(c => c.status === 'unknown'));
  assert.equal(s.command('production','advance').ok, false);
});

test('recovery requires observation and preserves the original failed release', () => {
  const s = new Store();
  s.command('production','regression');
  s.tick(8);
  const failure = s.get('production');
  assert.equal(failure.decision.verdict, 'fail');
  assert.ok(failure.historicalFailure);
  assert.equal(s.command('production','recover').ok, true);
  assert.equal(s.get('production').decision.verdict, 'pending');
  assert.equal(s.get('production').checks[0].sampleCount, 0);
  s.tick(16);
  assert.equal(s.get('production').snapshot.rollout.observed, 0);
  assert.equal(s.get('production').decision.verdict, 'pending');
  assert.ok(s.get('production').checks[0].sampleCount > 0);
  s.tick(6);
  const recovered = s.get('production');
  assert.equal(recovered.decision.verdict, 'pass');
  assert.equal(recovered.decision.title, 'Blue recovery verified');
  assert.deepEqual(recovered.historicalFailure, failure.historicalFailure);
  assert.equal(recovered.snapshot.rollout.completedWrites, 'Preserved');
});

test('stale metrics cannot verify an otherwise converged recovery', () => {
  const s = new Store();
  s.command('production','regression');
  s.tick(8);
  s.setSourceMode('production','stale');
  s.command('production','recover');
  s.tick(25);
  assert.equal(s.get('production').snapshot.rollout.observed, 0);
  assert.equal(s.get('production').decision.verdict, 'inconclusive');
  s.setSourceMode('production','live');
  assert.equal(s.get('production').decision.verdict, 'pass');
});

test('metric populations distinguish requests, matured outcomes and pending jobs', () => {
  const s = new Store();
  const [errors, latency, checkout, queue] = s.get('production').checks;
  assert.equal(errors.populationLabel, 'Eligible API requests');
  assert.equal(latency.populationLabel, 'Request-duration samples');
  assert.match(checkout.populationLabel, /matured checkout attempts/);
  assert.match(queue.populationLabel, /Pending eligible jobs/);
  assert.ok(checkout.sampleCount < errors.sampleCount);
  assert.ok(queue.sampleCount < errors.sampleCount);
  assert.equal(checkout.value, Math.round(checkout.successCount/checkout.sampleCount*10000)/100);
  assert.equal(s.get('staging').checks[0].baseline, null);
});

test('preview aliases use the actual deterministic candidate and preserve run history', () => {
  const s = new Store();
  const original = s.get('production').snapshot.preview.runId;
  assert.equal(s.command('production','preview-broken').ok, true);
  s.tick(80);
  const broken = s.get('production').snapshot.preview;
  assert.equal(broken.candidate, 'broken');
  assert.equal(broken.status, 'failed');
  assert.ok(broken.history.some(run => run.runId === original));
  assert.equal(s.command('production','preview-fixed').ok, true);
  s.tick(80);
  assert.equal(s.get('production').snapshot.preview.status, 'passed');
});

test('workspace scope covers six systems and retains distinct identities', () => {
  const s = new Store();
  assert.equal(new Set(s.catalog().map(r => r.meta.systemId)).size, 6);
  assert.deepEqual(s.catalog({projectId:'customer'}).map(r => r.id), ['identity-production','notifications-beta']);
  assert.equal(s.catalog({systemId:'checkout'}).length, 3);
  assert.equal(s.catalog({projectId:'unknown'}).length, 0);
  const identity = s.get('identity-production');
  assert.equal(identity.meta.project, 'Customer platform');
  assert.equal(identity.checks[2].name, 'Sign-in completion');
  assert.match(identity.checks[2].populationLabel, /sign-in attempts/);
  assert.ok(identity.checks.every(check => check.query.startsWith('identity/')));
  assert.equal(identity.snapshot.rollout.greenArtifact, identity.meta.artifact);
  assert.notEqual(identity.snapshot.rollout.greenArtifact, s.get('production').snapshot.rollout.greenArtifact);
  assert.equal(identity.snapshot.preview, null);
  assert.deepEqual(identity.snapshot.traces, []);
  assert.ok(identity.snapshot.events.every(event => event.scope === 'rollout'));
});

test('commands target one system and release without changing neighboring records', () => {
  const s = new Store();
  const identityBefore = s.get('identity-production');
  s.command('production','regression');
  assert.deepEqual(s.get('identity-production'), identityBefore);
  assert.equal(s.command('identity-production','preview-broken').ok, false);
  assert.equal(s.get('search-production').decision.canResume, true);
  assert.equal(s.get('notifications-beta').decision.verdict, 'inconclusive');
  assert.equal(s.get('fulfillment-production').decision.verdict, 'fail');
  assert.match(s.get('fulfillment-production').historicalFailure.reasons.join(' '), /Dispatch completion/);
  assert.doesNotMatch(s.get('fulfillment-production').historicalFailure.reasons.join(' '), /Checkout/);
});

console.log(`${passed} release-store semantic checks passed.`);
