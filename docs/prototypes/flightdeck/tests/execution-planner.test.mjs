import assert from 'node:assert/strict';
import test from 'node:test';
import {routeExecution,deploymentBlueprint,MANAGED_LIMITS,PUBLIC_EXAMPLE,TRANSFER_PHASES} from '../dist/execution.mjs';

const valid={repository:'example/service',revision:'a'.repeat(40),source:'github',workload:'worker-web',os:'linux',arch:'x86_64',minutes:10,memoryGB:4,diskGB:8,vcpus:2,preference:'auto'};
test('managed routing fits the qualified paid profile without claiming execution or capacity',()=>{
  const plan=routeExecution(valid);
  assert.equal(plan.selectedProvider,'cloudflare-builds');assert.equal(plan.routeEligible,true);
  assert.equal(plan.executionReady,false);assert.equal(plan.capacityStatus,'not_observed');
  assert.equal(plan.configurationStatus,'configuration_required');
  assert.equal(routeExecution({...valid,...MANAGED_LIMITS}).managedEligible,true);
});
test('Source snapshots, Bazel and native platforms route to fleet',()=>{
  for(const override of [{source:'source'},{workload:'bazel-native'},{os:'macos'},{os:'windows'},{arch:'arm64'}]){
    const plan=routeExecution({...valid,...override});
    assert.equal(plan.selectedProvider,'private-fleet');assert.equal(plan.routeEligible,true);
    assert.equal(plan.executionReady,false);assert(plan.managedBlockers.length>0);
  }
});
test('every managed resource limit routes oversized work away from managed builds',()=>{
  for(const field of ['minutes','memoryGB','diskGB','vcpus']){
    const plan=routeExecution({...valid,[field]:MANAGED_LIMITS[field]+1});
    assert.equal(plan.selectedProvider,'private-fleet');
    assert(plan.managedBlockers.some(x=>x.code==='MANAGED_LIMIT_EXCEEDED'&&x.field===field));
    const forced=routeExecution({...valid,[field]:MANAGED_LIMITS[field]+1,preference:'cloudflare-builds'});
    assert.equal(forced.selectedProvider,'cloudflare-builds');assert.equal(forced.routeEligible,false);
  }
});
test('explicit fleet selection is retained even when managed builds fit',()=>{
  const plan=routeExecution({...valid,preference:'private-fleet'});
  assert.equal(plan.selectedProvider,'private-fleet');assert.equal(plan.recommendedProvider,'cloudflare-builds');
  assert.equal(plan.routeEligible,true);
});
test('moving refs, short hashes, missing source and invalid resource requests cannot become eligible',()=>{
  for(const override of [{revision:'main'},{revision:'abc1234'},{revision:''},{revision:'g'.repeat(40)},{revision:'a'.repeat(64)},{repository:''},{repository:'../escape'},{minutes:0},{memoryGB:-1},{diskGB:'Infinity'},{vcpus:1.5},{source:'unknown'},{preference:'unchecked'}]){
    const plan=routeExecution({...valid,...override});
    assert.equal(plan.routeEligible,false);assert(plan.errors.length>0);
  }
});
test('export binds immutable source and requirements while retaining qualification blockers',()=>{
  const input={...valid,revision:'B'.repeat(40),source:'source',preference:'private-fleet'};
  const blueprint=deploymentBlueprint(input);
  assert.equal(blueprint.source.commit,'b'.repeat(40));assert.equal(input.revision,'B'.repeat(40));
  assert.equal(blueprint.execution.selectedProvider,'private-fleet');assert.equal(blueprint.execution.ready,false);
  assert.equal(blueprint.execution.requirements.memoryGB,4);assert(blueprint.blockers.length>=4);
  assert.deepEqual(blueprint.release.stages,['build','verify','promote','observe']);
  assert.equal(blueprint.release.trafficRollbackRestoresDurableData,false);
  assert.equal(blueprint.migration.authorityTransferred,false);
  assert.equal(blueprint.privateFleet.bazelReapi,'private_network_only');
  assert.equal(blueprint.privateFleet.preferredPath,'qualified_outbound_agent_bridge');
  assert.equal(blueprint.privateFleet.existingMeshRetained,true);
  assert.equal(blueprint.privateFleet.schedulingAuthorityTransferred,false);
  assert.deepEqual(blueprint.privateFleet.optionalGatewayPath,['runway_worker','workers_vpc_service','cloudflared_tunnel','fleet_gateway']);
});
test('invalid draft exports omit unvalidated source identity and remain blocked',()=>{
  const blueprint=deploymentBlueprint({...valid,revision:'main',repository:'https://token@example.invalid/repo'});
  assert.equal(blueprint.status,'invalid_draft');assert.equal(blueprint.source.commit,null);
  assert.equal(blueprint.source.repository,null);assert.equal(blueprint.execution.routeEligible,false);
});
test('public migration example retains the existing target identity and no claimed transfer',()=>{
  assert.equal(PUBLIC_EXAMPLE.sample,true);assert.equal(PUBLIC_EXAMPLE.application,'flightdeck');
  assert.equal(PUBLIC_EXAMPLE.authorityTransferred,false);assert.match(PUBLIC_EXAMPLE.revision,/^[a-f0-9]{40}$/);
  assert.deepEqual(TRANSFER_PHASES.map(x=>x.id),['inventory','shadow','rehearse','drain','revoke','fence','observe']);
});
