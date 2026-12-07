'use strict';
const assert = require('node:assert/strict');
const Catalog = require('../dist/workspace-catalog.js');
const Builds = require('../dist/build-store.js');
const Releases = require('../dist/release-store.js');
const Previews = require('../dist/preview-store.js');
const Provider = require('../dist/branchline-provider.js');
let passed = 0;
const test = (name, run) => {run();passed++;console.log('PASS ' + name);};
const catalog = new Catalog();
const builds = new Builds({catalog});
const releases = new Releases({catalog,builds});
const previews = new Previews({catalog,builds});
const snapshot = scope => Provider.snapshot({catalog,builds,releases,previews,scope});

test('complete local projection identifies every authority and entity family', () => {
  const value = snapshot({});
  assert.equal(value.mode,'full_snapshot');
  assert.equal(value.delivery.connected,false);
  assert.equal(value.delivery.commandsEndpoint,null);
  for (const kind of ['Build','Artifact','ArtifactManifest','VerificationEvidence','Release','Deployment','Environment']) {
    assert.ok(value.entities.some(entity => entity.kind === kind),kind);
  }
  assert.equal(new Set(value.entities.map(entity => entity.entityRef)).size,value.entities.length);
  assert.ok(value.entities.filter(entity => entity.kind === 'VerificationEvidence').every(entity => entity.authority === 'Verify'));
  assert.ok(value.entities.every(entity => entity.simulated === true));
});

test('build-backed preview and release preserve the exact source composition in Atlas projections', () => {
  const composed = builds.compose('build-4114',{environment:'staging'});
  assert.equal(composed.ok,true);
  const release = releases.createFromManifest(composed.manifest,{builds,environment:'staging'});
  const preview = previews.createFromManifest(composed.manifest,{builds});
  assert.equal(release.ok,true);assert.equal(preview.ok,true);
  const value = snapshot({systemId:'checkout',projectId:'commerce'});
  const deployment = value.entities.find(entity => entity.kind === 'Deployment' && entity.id === release.release.id);
  const projectedRelease = value.entities.find(entity => entity.entityRef === deployment.spec.releaseRef);
  const environment = value.entities.find(entity => entity.kind === 'Environment' && entity.id === preview.environment.id);
  assert.equal(deployment.spec.desired.artifact,composed.manifest.digest);
  assert.equal(projectedRelease.spec.manifestDigest,composed.manifest.digest);
  assert.equal(projectedRelease.spec.verificationReceipt.id,composed.manifest.verification.id);
  assert.equal(environment.spec.manifestDigest,composed.manifest.digest);
  assert.notEqual(environment.spec.verification.status,'passed');
  assert.ok(projectedRelease.relations.some(relation => relation.targetRef === 'composition:branchline/' + composed.manifest.digest));
  assert.equal(deployment.spec.observed.verdict,'pending');
});

test('scoped snapshots include no builds or runtime entities from unrelated systems', () => {
  const value = snapshot({systemId:'identity',projectId:'customer'});
  assert.equal(value.completeWithinScope,true);
  for (const entity of value.entities) {
    if (entity.spec.systemId) assert.equal(entity.spec.systemId,'identity');
    if (entity.spec.systemRef) assert.equal(entity.spec.systemRef,'service:atlas/identity');
    if (entity.kind === 'Build') assert.equal(builds.get(entity.id).systemId,'identity');
  }
  assert.ok(value.entities.length > 0);
});

test('snapshot cursor is stable for an unchanged state and changes with delivery observations', () => {
  const before = snapshot({systemId:'checkout'});
  assert.equal(snapshot({systemId:'checkout'}).cursor,before.cursor);
  releases.tick(1);
  assert.notEqual(snapshot({systemId:'checkout'}).cursor,before.cursor);
});

test('destroyed previews remain explicit archived records and exports cannot mutate controllers', () => {
  const env = previews.list({systemId:'checkout'}).find(value => !['destroyed','destroying'].includes(value.state));
  const result = previews.command(env.id,'destroy',{confirmed:true});
  assert.equal(result.ok,true);previews.tick(120);
  const value = snapshot({systemId:'checkout'});
  const projected = value.entities.find(entity => entity.kind === 'Environment' && entity.id === env.id);
  assert.equal(projected.spec.state,'destroyed');assert.equal(projected.spec.archived,true);
  projected.spec.state = 'ready';
  assert.equal(previews.get(env.id).state,'destroyed');
});

test('identical retry never overwrites immutable composition provenance or old Verify evidence', () => {
  const candidate=builds.getCandidate('build-4114');
  const manifestRef='composition:branchline/' + candidate.digest;
  const before=snapshot({systemId:'checkout'}).entities.find(entity => entity.entityRef===manifestRef);
  const retried=builds.retry('build-4114');assert.equal(retried.ok,true);builds.tick(100);
  const after=snapshot({systemId:'checkout'}).entities.find(entity => entity.entityRef===manifestRef);
  assert.deepEqual(after.spec,before.spec);
  assert.ok(after.relations.some(relation => relation.targetRef==='build:branchline/build-4114'));
  assert.ok(after.relations.some(relation => relation.targetRef==='build:branchline/' + retried.build.id));
  assert.equal(builds.verify('build-4114',{rerun:true}).ok,true);
  const rerun=snapshot({systemId:'checkout'});
  assert.ok(rerun.entities.some(entity => entity.entityRef==='verification:verify/' + candidate.verification.id && entity.spec.status==='passed'));
  assert.ok(rerun.entities.some(entity => entity.kind==='VerificationEvidence' && entity.spec.status==='running'));
});
console.log(passed + ' provider projection checks passed.');
