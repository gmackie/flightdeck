import assert from 'node:assert/strict';
import test from 'node:test';
import {DEMO_MANIFEST, ENVIRONMENTS, SCENARIOS, manifestDemo} from '../dist/manifest-demo.mjs';

test('every package is accounted for, with distinct module bundles and owning Worker units', () => {
  const manifest = DEMO_MANIFEST.manifest;
  assert.equal(manifest.components.length, 6);
  assert.equal(manifest.bundles.length, 6);
  assert.equal(manifest.units.length, 2);
  for (const component of manifest.components) {
    const bundle = manifest.bundles.find(item => item.id === component.bundleId);
    const unit = manifest.units.find(item => item.id === component.unitId);
    assert(bundle, `${component.id} has a bundle`);
    assert(unit.componentIds.includes(component.id));
    assert.equal(bundle.kind, component.kind === 'worker' ? 'worker' : component.kind === 'container' ? 'container' : 'module');
    const worker = manifest.components.find(item => item.id === unit.workerComponentId);
    assert.equal(worker.kind, 'worker');
    assert.equal(worker.unitId, unit.id);
    if (component.kind === 'container') {
      const host = manifest.components.find(item => item.id === component.hostComponentId);
      assert.equal(host.kind, 'durable-object');
      assert.equal(host.unitId, component.unitId);
    }
  }
});

test('all environment and scenario changes preserve the same immutable artifact identity', () => {
  for (const scenario of SCENARIOS) for (const environment of ENVIRONMENTS) {
    const demo = manifestDemo({scenario:scenario.id,environment:environment.id});
    assert.deepEqual(demo.envelope, DEMO_MANIFEST);
    for (const leg of demo.legs) {
      assert.equal(leg.manifestDigest, DEMO_MANIFEST.digest);
      assert.deepEqual(leg.bundleDigests, DEMO_MANIFEST.manifest.bundles.map(item => item.digest));
      assert.equal(leg.dispatchEnabled, false);
      assert.equal(leg.providerObserved, false);
      assert.equal(leg.state, 'blocked');
    }
    assert.equal(demo.sample, true);
    assert.equal(demo.synthetic, true);
    assert.equal(demo.blobAvailable, false);
    assert.equal(demo.dispatchEnabled, false);
  }
});

test('missing secret references block only their intended environment mapping', () => {
  for (const [scenario,environment,requirement] of [['missing-staging','staging','registry-access'],['missing-production','production','source-access']]) {
    const demo = manifestDemo({scenario});
    for (const leg of demo.legs) {
      assert.deepEqual(leg.missingRequirements, leg.environmentId === environment ? [requirement] : []);
      assert.equal(leg.mappingStatus, leg.environmentId === environment ? 'missing_reference' : 'references_drafted');
      assert.equal(leg.dispatchEnabled, false, 'a drafted mapping is not deployment permission');
    }
    assert.equal(demo.profiles.find(item => item.id === environment).secrets.some(item => item.requirementId === requirement), false);
  }
});

test('tracked rotation changes the environment revision and binding snapshot without inventing value versions', () => {
  const before = manifestDemo();
  const after = manifestDemo({scenario:'rotated-staging'});
  const oldProfile = before.profiles.find(item => item.id === 'staging');
  const newProfile = after.profiles.find(item => item.id === 'staging');
  assert.notEqual(newProfile.revision, oldProfile.revision);
  assert.notEqual(after.legs[1].bindingSnapshotDigest, before.legs[1].bindingSnapshotDigest);
  assert.equal(newProfile.configurationDigest, oldProfile.configurationDigest);
  assert.equal(newProfile.secrets[0].semantics, 'mutable-slot');
  assert.equal(newProfile.secrets[0].rotationRevision, 'demo-rotation-2');
  assert.deepEqual(after.envelope, before.envelope);
  assert.deepEqual(after.profiles[0], before.profiles[0]);
  assert.deepEqual(after.profiles[2], before.profiles[2]);
});

test('environment references share one Secrets Store per account and retain distinct secret names', () => {
  for (const scenario of SCENARIOS) {
    const demo = manifestDemo({scenario:scenario.id});
    const secrets = demo.profiles.flatMap(profile => profile.secrets);
    for (const accountId of new Set(secrets.map(secret => secret.accountId))) {
      const accountSecrets = secrets.filter(secret => secret.accountId === accountId);
      assert.equal(new Set(accountSecrets.map(secret => secret.storeId)).size, 1);
      assert.equal(new Set(accountSecrets.map(secret => secret.secretName)).size, accountSecrets.length);
    }
  }
});

test('Alchemy projection deploys materialized Workers and already-pushed OCI images by digest', () => {
  for (const environment of ENVIRONMENTS) {
    const demo = manifestDemo({environment:environment.id});
    const profile = demo.profiles.find(item => item.id === environment.id);
    assert.equal(demo.alchemyInput.stage, environment.id);
    assert.equal(demo.alchemyInput.deployEnabled, false);
    for (const worker of demo.alchemyInput.workers) {
      assert.equal(worker.bundle, false);
      assert.equal(worker.materializationRequired, true);
      assert.equal(worker.workerName, profile.unitNames.find(item => item.unitId === worker.unitId).workerName);
      assert(demo.envelope.manifest.bundles.some(item => item.digest === worker.bundleDigest && item.kind === 'worker'));
    }
    for (const image of demo.alchemyInput.containers) {
      const component = demo.envelope.manifest.components.find(item => item.id === image.componentId);
      const bundle = demo.envelope.manifest.bundles.find(item => item.id === component.bundleId);
      assert(image.image.endsWith('@' + bundle.digest));
      assert.equal(image.buildDuringDeployment, false);
      assert.equal(image.registryAvailability, 'unobserved');
    }
  }
});

test('projection never promotes caller fields into secret material or activation state', () => {
  const demo = manifestDemo({environment:'staging',secretValue:'do-not-export',token:'do-not-export',dispatchEnabled:true,observedProviderState:true});
  assert.equal(JSON.stringify(demo).includes('do-not-export'), false);
  assert.equal(demo.dispatchEnabled, false);
  assert.equal(demo.alchemyInput.deployEnabled, false);
  for (const profile of demo.profiles) for (const secret of profile.secrets) {
    assert.deepEqual(Object.keys(secret).sort(), ['requirementId','kind','accountId','storeId','secretName','rotationRevision','semantics'].sort());
  }
  assert.throws(() => manifestDemo({scenario:'unrecognized'}), RangeError);
  assert.throws(() => manifestDemo({environment:'unrecognized'}), RangeError);
  const another = manifestDemo();
  demo.envelope.manifest.units.length = 0;
  assert.equal(another.envelope.manifest.units.length, 2);
  assert.equal(DEMO_MANIFEST.manifest.units.length, 2);
});
