'use strict';
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const Catalog=require('../dist/workspace-catalog.js');
const Delivery=require('../dist/delivery-store.js');
let passed=0;
const test=(name,fn)=>{fn();passed++;console.log('PASS '+name);};
const make=(storage)=>new Delivery({catalog:new Catalog(),storage});
const memory=()=>{const data=new Map();return {getItem:k=>data.get(k)||null,setItem:(k,v)=>data.set(k,v)};};
const plan=(s,id='hiring-platform',kind='apply',artifact)=>{const p=s.createPlan(id,kind,artifact);assert.equal(p.ok,true,p.reason);return p.plan;};
const start=(s,id='hiring-platform',kind='apply',artifact)=>{const p=plan(s,id,kind,artifact);assert.equal(s.approve(id,p.id,{writerStopped:true,checkpointRetained:true}).ok,true);assert.equal(s.apply(id,p.id).ok,true);return p;};
const healthy=()=>{const s=make();start(s);s.tick(90);assert.equal(s.get('hiring-platform').gate.verdict,'pass');return s;};

test('downloadable manifests have exact SHA-256 identities and defensive reads',()=>{
  const s=make();assert.equal(s.artifacts().length,16);
  for(const a of s.artifacts()){
    assert.equal(a.digest,'sha256:'+crypto.createHash('sha256').update(a.content).digest('hex'));
    assert.equal(a.byteLength,Buffer.byteLength(a.content));
    assert.deepEqual(a.manifest,JSON.parse(a.content));
    a.manifest.source.revision='tampered';assert.notEqual(s.artifact(a.id).manifest.source.revision,'tampered');
  }
});

test('systems and artifact scopes do not fabricate releases for registered systems',()=>{
  const catalog=new Catalog();catalog.addSystem({projectId:'customer',name:'Unbuilt service',adapters:['Branchline native']});
  const s=new Delivery({catalog});assert.equal(s.list().length,7);
  assert.equal(s.list({systemId:'unbuilt-service'}).length,0);
  assert.ok(s.artifacts({systemId:'checkout'}).every(a=>a.systemId==='checkout'));
  assert.equal(s.createPlan('hiring-platform','apply','checkout-candidate').ok,false);
});

test('exact approval is required and consumed by a single apply',()=>{
  const s=make(),p=plan(s);
  assert.equal(s.apply('hiring-platform',p.id).ok,false);
  assert.equal(s.approve('hiring-platform','another-plan').ok,false);
  assert.equal(s.approve('hiring-platform',p.id).ok,true);
  assert.equal(s.apply('hiring-platform',p.id).ok,true);
  assert.equal(s.apply('hiring-platform',p.id).ok,false);
  s.tick(40);assert.equal(s.apply('hiring-platform',p.id).ok,false);
  assert.equal(s.get('hiring-platform').plan.approval,null);
});

test('drift, replacement evidence and expiry each revoke pending approval',()=>{
  for(const change of ['drift','evidence','expiry']){
    const s=make(),p=plan(s);s.approve('hiring-platform',p.id);
    if(change==='drift')s.simulateDrift('hiring-platform');
    if(change==='evidence')s.verifyArtifact('hiring-platform','hiring-platform-candidate');
    if(change==='expiry')s.tick(121);
    assert.equal(s.get('hiring-platform').planCurrent,false,change);
    assert.equal(s.apply('hiring-platform',p.id).ok,false,change);
  }
});

test('convergence and health are separate; ownership blocks production promotion',()=>{
  const s=make(),p=start(s);s.tick(p.changes.length*3);
  const converged=s.get('hiring-platform');assert.equal(converged.plan.status,'applied');assert.notEqual(converged.gate.verdict,'pass');
  assert.equal(converged.receipts[0].verdict,'observed');
  s.tick(30);assert.equal(s.get('hiring-platform').gate.verdict,'pass');
  assert.match(s.promotionGate('hiring-platform','hiring-platform-candidate').reason,/owner/i);
  s.acceptOwnership('hiring-platform');assert.equal(s.promotionGate('hiring-platform','hiring-platform-candidate').ok,true);
});

test('immutable promotion uses compare-and-swap without deploying or rebuilding',()=>{
  const s=healthy();s.acceptOwnership('hiring-platform');const before=s.get('hiring-platform'),a=s.artifact('hiring-platform-candidate');
  assert.equal(s.promote('hiring-platform',a.id,'production','incorrect-previous').ok,false);
  const result=s.promote('hiring-platform',a.id,'production',before.channels.production);assert.equal(result.ok,true);
  assert.equal(result.receipt.digest,a.digest);assert.deepEqual(s.artifact(a.id),a);
  assert.equal(s.get('hiring-platform').stateSerial,before.stateSerial);
  assert.equal(s.get('hiring-platform').operation,null);
  assert.equal(s.promote('hiring-platform',a.id,'production',before.channels.production).ok,false);
});

test('telemetry restoration needs fresh samples and a complete new window',()=>{
  const s=healthy();s.acceptOwnership('hiring-platform');
  s.setMetricMode('hiring-platform','stale');s.tick(90);
  assert.equal(s.get('hiring-platform').gate.verdict,'inconclusive');
  s.setMetricMode('hiring-platform','live');
  let t=s.get('hiring-platform');assert.equal(t.gate.verdict,'inconclusive');assert.equal(t.metrics.requests,0);assert.equal(t.metrics.elapsed,0);
  assert.equal(s.promotionGate(t.id,t.desiredArtifactId).ok,false);
  s.tick(1);assert.notEqual(s.get(t.id).gate.verdict,'pass');
  s.tick(29);assert.equal(s.get(t.id).gate.verdict,'pass');
  s.setMetricMode(t.id,'low');s.tick(40);assert.equal(s.get(t.id).gate.verdict,'inconclusive');
  s.setMetricMode(t.id,'live');assert.notEqual(s.get(t.id).gate.verdict,'pass');
  s.tick(30);assert.equal(s.get(t.id).gate.verdict,'pass');
});

test('partial adoption cannot claim a full-system artifact or health pass',()=>{
  const s=make(),p=plan(s,'checkout','adopt');
  assert.equal(s.approve('checkout',p.id).ok,false);
  assert.equal(s.approve('checkout',p.id,{writerStopped:true,checkpointRetained:true}).ok,true);
  assert.equal(s.apply('checkout',p.id).ok,true);s.tick(40);
  let t=s.get('checkout');assert.equal(t.controlMode,'mixed');assert.ok(t.resources.some(r=>r.authority==='External'));
  assert.equal(t.resources.find(r=>r.id==='web').authority,'External');
  start(s,'checkout');s.tick(90);t=s.get('checkout');
  assert.equal(t.nativeArtifactId,'checkout-candidate');assert.equal(t.observedArtifactId,null);
  assert.equal(t.gate.verdict,'inconclusive');assert.match(t.gate.reason,/native subset/);
  assert.equal(s.promotionGate('checkout','checkout-candidate').ok,false);
});

test('lost response stops dispatch; independent provider readback resolves the pending write',()=>{
  const s=make(),p=start(s);s.tick(3);assert.equal(s.interrupt('hiring-platform').ok,true);
  let t=s.get('hiring-platform');const completed=t.operation.completed,pending=t.operation.pending.resourceId;
  const before=t.resources.find(r=>r.id===pending).observed;assert.notEqual(before,t.operation.pending.desiredRevision);
  s.tick(20);t=s.get(t.id);assert.equal(t.operation.completed,completed);assert.equal(t.recoveryRequired,true);
  assert.equal(s.createPlan(t.id).ok,false);assert.equal(s.apply(t.id,p.id).ok,false);
  assert.equal(s.reconcileOperation(t.id).ok,true);assert.equal(s.get(t.id).recoveryRequired,true);
  s.tick(3);assert.equal(s.get(t.id).recoveryRequired,true);
  s.tick(1);t=s.get(t.id);assert.equal(t.recoveryRequired,false);assert.equal(t.operation,null);
  assert.notEqual(t.resources.find(r=>r.id===pending).observed,before);
  assert.ok(t.receipts[0].readback.every(r=>r.source==='Synthetic provider readback'));
  assert.equal(t.receipts[0].verdict,'inconclusive');assert.equal(t.observedArtifactId,null);
  const next=plan(s);assert.equal(next.changes.length,p.changes.length-completed-1);
});

test('reloading an in-flight operation keeps emergency state and denies approval reuse',()=>{
  const storage=memory(),s=make(storage),p=start(s);s.tick(3);s.interrupt('hiring-platform');
  const restored=make(storage),t=restored.get('hiring-platform');
  assert.equal(t.recoveryRequired,true);assert.ok(t.operation.checkpoint);assert.equal(restored.apply(t.id,p.id).ok,false);
  restored.reconcileOperation(t.id);restored.tick(4);
  assert.equal(restored.get(t.id).recoveryRequired,false);
  assert.ok(restored.get(t.id).receipts[0].readback.length>0);
});

test('an expired execution lease cannot dispatch another provider mutation',()=>{
  const s=make();start(s);const before=JSON.parse(JSON.stringify(s.providerState['hiring-platform']));
  s.targets['hiring-platform'].operation.leaseExpiresAt=-1;s.tick(10);
  const t=s.get('hiring-platform');assert.equal(t.recoveryRequired,true);assert.equal(t.operation.completed,0);
  assert.deepEqual(s.providerState['hiring-platform'],before);assert.equal(t.operation.pending,undefined);
});

test('readback of the final write permits an explicit fresh observation window',()=>{
  const s=healthy();s.simulateDrift('hiring-platform');const p=start(s,'hiring-platform','reconcile');
  assert.equal(p.changes.length,1);s.interrupt('hiring-platform');
  assert.equal(s.startObservations('hiring-platform').ok,false);
  s.reconcileOperation('hiring-platform');s.tick(4);
  let t=s.get('hiring-platform');assert.equal(t.recoveryRequired,false);assert.equal(t.observedArtifactId,t.desiredArtifactId);
  assert.equal(t.plan.status,'interrupted');assert.equal(t.metrics,null);assert.equal(t.observationGate.ok,true);
  assert.equal(s.createPlan(t.id).ok,false);
  const receipt=JSON.parse(JSON.stringify(t.receipts[0]));
  assert.equal(s.startObservations(t.id).ok,true);t=s.get(t.id);
  assert.equal(t.metrics.requests,0);assert.equal(t.metrics.elapsed,0);assert.notEqual(t.gate.verdict,'pass');
  s.tick(30);t=s.get(t.id);assert.equal(t.gate.verdict,'pass');assert.deepEqual(t.receipts[0],receipt);assert.equal(t.receipts[0].verdict,'inconclusive');
});

test('artifact recovery retains the failed receipt and starts new observations',()=>{
  const s=healthy();s.injectRegression('hiring-platform');s.tick(1);
  const failed=s.get('hiring-platform');assert.equal(failed.gate.verdict,'fail');assert.equal(failed.failureHistory.length,1);
  assert.equal(s.createPlan(failed.id,'recover').ok,false);
  s.verifyArtifact(failed.id,failed.previousArtifactId);const p=start(s,failed.id,'recover');s.tick(p.changes.length*3);
  assert.notEqual(s.get(failed.id).gate.verdict,'pass');s.tick(30);
  const recovered=s.get(failed.id);assert.equal(recovered.gate.verdict,'pass');assert.equal(recovered.observedArtifactId,failed.previousArtifactId);
  assert.deepEqual(recovered.failureHistory,failed.failureHistory);
});

test('new drift revokes a healthy promotion gate',()=>{
  const s=healthy();s.acceptOwnership('hiring-platform');assert.equal(s.promotionGate('hiring-platform','hiring-platform-candidate').ok,true);
  s.simulateDrift('hiring-platform');assert.equal(s.get('hiring-platform').gate.verdict,'inconclusive');
  assert.equal(s.promotionGate('hiring-platform','hiring-platform-candidate').ok,false);
});

test('Atlas handoff preserves unknown references without implicit authorization',()=>{
  const s=make();const known=s.resolveHandoff('?source=atlas&service=s-talent&target=talent-pr42');
  assert.equal(known.systemId,'hiring-platform');assert.equal(known.target,'talent-pr42');assert.equal(known.targetLinked,false);assert.equal(known.authorized,false);
  const unknown=s.resolveHandoff('?source=atlas&service=unknown-service&target=unknown-target');
  assert.equal(unknown.systemId,null);assert.equal(unknown.linked,false);assert.equal(unknown.target,'unknown-target');
  assert.equal(s.resolveHandoff('?source=another-system&service=s-talent'),null);
});

test('storage denial and corruption do not prevent local state operations',()=>{
  const s=make({getItem(){return '{invalid';},setItem(){throw new Error('Denied');}});
  assert.equal(s.persistenceAvailable,false);assert.equal(s.createPlan('hiring-platform').ok,true);
  const t=s.get('hiring-platform');t.plan.approval={binding:t.plan.binding};t.plan.status='approved';
  assert.equal(s.apply(t.id,t.plan.id).ok,false);
});

console.log(`${passed} delivery-store semantic checks passed.`);
