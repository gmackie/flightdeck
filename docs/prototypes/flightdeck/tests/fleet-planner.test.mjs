import assert from 'node:assert/strict';
import test from 'node:test';
import {FLEET_DEFAULTS, FLEET_LANES, FLEET_TRANSPORTS, FLEET_ADOPTION_PHASES, planHetznerFleet} from '../dist/fleet-model.mjs';

test('existing Hetzner hosting, Tailscale mesh and ForgeGraph authority stay distinct', () => {
  const plan = planHetznerFleet();
  assert.equal(plan.proposal.hosting, 'hetzner');
  assert.equal(plan.proposal.nodeMesh, 'tailscale');
  assert.equal(plan.proposal.currentScheduler, 'forgegraph');
  assert.equal(plan.scheduler.currentOwner, 'forgegraph');
  assert.equal(plan.connectivity.tailscaleRetained, true);
  assert.equal(plan.connectivity.funnelRequired, false);
  assert.equal(plan.inventory.status, 'not_connected');
  assert.equal(plan.inventory.observedNodeCount, null);
  assert.equal(plan.inventory.capacityStatus, 'not_observed');
  assert.equal(plan.existingControl.compatibilityStatus, 'deployed_contract_unverified');
  assert.deepEqual(plan.existingControl.protocols, ['https_polling', 'websocket_hub']);
});

test('outbound control and optional VPC gateway retain authority while direct Worker tailnet access is blocked', () => {
  for (const transport of ['outbound-bridge', 'workers-vpc']) {
    const plan = planHetznerFleet({transport});
    assert.equal(plan.designEligible, true);
    assert.equal(plan.connectivity.supportedDesign, true);
    assert.equal(plan.connectivity.changesSchedulingAuthority, false);
    assert.equal(plan.connectivity.changesDeploymentAuthority, false);
    assert.equal(plan.transfer.ready, false);
  }
  const unsupported = planHetznerFleet({transport: 'direct-tailnet'});
  assert.equal(unsupported.designEligible, false);
  assert.equal(unsupported.connectivity.supportedDesign, false);
  assert(unsupported.designBlockers.some(item => item.code === 'WORKER_HAS_NO_TAILNET_ROUTE'));
});

test('lane admission preserves database and production trust boundaries', () => {
  const expected = {
    'container-pool': {'trusted-build': true, 'untrusted-build': true, 'target-deployment': false},
    'database-serial': {'trusted-build': true, 'untrusted-build': false, 'target-deployment': false},
    'production-host': {'trusted-build': false, 'untrusted-build': false, 'target-deployment': true},
  };
  for (const [lane, workloads] of Object.entries(expected)) {
    for (const [workload, designEligible] of Object.entries(workloads)) {
      const plan = planHetznerFleet({lane, workload});
      assert.equal(plan.designEligible, designEligible, `${lane} / ${workload}`);
      assert.equal(plan.transfer.ready, false, 'valid design still needs real qualification');
      if (!designEligible) assert(plan.designBlockers.length > 0);
    }
  }
  const database = planHetznerFleet({lane: 'database-serial'});
  assert(database.requirements.some(item => item.id === 'database-lease' && !item.observed));
  const production = planHetznerFleet({lane: 'production-host', workload: 'target-deployment'});
  assert(production.requirements.some(item => item.id === 'deployment-target' && !item.observed));
  assert.equal(production.scheduler.deploymentOwnershipScope, 'separate_per_target');
});

test('cancellation, ambiguous retry and unknown outcomes cannot be treated as a drained pool', () => {
  for (const operationOutcome of ['unobserved', 'cancel-pending', 'retry-ambiguous', 'unknown']) {
    const plan = planHetznerFleet({operationOutcome});
    assert.equal(plan.transfer.ready, false);
    assert(plan.transfer.blockers.some(item => item.code === 'OPERATIONS_UNRECONCILED'));
  }
  const assumed = planHetznerFleet({operationOutcome: 'reconciled'});
  assert.equal(assumed.transfer.ready, false);
  assert(assumed.transfer.blockers.some(item => item.code === 'RECONCILIATION_RECEIPTS_REQUIRED'));
  assert(assumed.transfer.blockers.some(item => item.code === 'INVENTORY_NOT_CONNECTED'));
});

test('all planning combinations stay read-only even with injected activation or inventory fields', () => {
  for (const lane of FLEET_LANES) {
    for (const transport of FLEET_TRANSPORTS) {
      const plan = planHetznerFleet({lane: lane.id, transport: transport.id, operationOutcome: 'reconciled', dispatchEnabled: true, authorityTransferred: true, networkChanged: true, inventory: {status: 'connected', observedNodeCount: 12}, token: 'must-not-export'});
      assert.equal(plan.mode, 'read_only');
      assert.equal(plan.dispatchEnabled, false);
      assert.equal(plan.authorityTransferred, false);
      assert.equal(plan.networkChanged, false);
      assert.equal(plan.transfer.ready, false);
      assert.equal(plan.inventory.observedNodeCount, null);
      assert.equal(JSON.stringify(plan).includes('must-not-export'), false);
    }
  }
});

test('node leases, capacity, cache trust and the two CI inventories require separate evidence', () => {
  const plan = planHetznerFleet({workload: 'untrusted-build'});
  assert.equal(plan.scheduler.scope, 'per_pool');
  assert.equal(plan.scheduler.nodeLeaseRequired, true);
  assert.equal(plan.scheduler.perNodeCapacityRequired, true);
  assert.equal(plan.scheduler.staleEpochRejectionRequired, true);
  assert(plan.requirements.some(item => item.id === 'container-isolation' && !item.observed));
  assert.deepEqual(plan.cache.partitionBy, ['tenant', 'repository_id', 'trust_class', 'platform', 'source_tree_digest', 'toolchain_digest']);
  assert.equal(plan.cache.untrustedMayWriteTrusted, false);
  assert.equal(plan.ciSources[0].id, 'forgejo_actions');
  assert.equal(plan.ciSources[0].queueMirrorProvesCapacity, false);
  assert.equal(plan.ciSources[1].id, 'forgegraph_native');
  assert.equal(plan.ciSources[1].genericFleetQualified, false);
  assert.equal(plan.ciSources[1].bazelReapiQualified, false);
  assert.equal(plan.ciSources[1].untrustedIsolationQualified, false);
});

test('pool adoption qualification precedes shadow and the old scheduler is revoked before fencing', () => {
  const phases = ['inventory', 'qualify', 'shadow', 'rehearse', 'drain', 'revoke', 'fence', 'canary'];
  assert.deepEqual(FLEET_ADOPTION_PHASES.map(phase => phase.id), phases);
  assert.deepEqual(planHetznerFleet().transfer.requiredPhases, phases);
});

test('invalid enums are blocked and never carried verbatim into the exported proposal', () => {
  for (const field of Object.keys(FLEET_DEFAULTS)) {
    const input = {...FLEET_DEFAULTS, [field]: 'https://secret@private.invalid'};
    const plan = planHetznerFleet(input);
    assert.equal(plan.status, 'invalid_draft');
    assert.equal(plan.designEligible, false);
    assert.equal(plan.proposal[field], null);
    assert(plan.errors.some(item => item.field === field));
    assert.equal(JSON.stringify(plan).includes('secret@private.invalid'), false);
    assert.equal(input[field], 'https://secret@private.invalid');
  }
});
