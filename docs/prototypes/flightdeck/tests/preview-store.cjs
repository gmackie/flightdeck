'use strict';
const assert = require('node:assert/strict');
const Store = require('../dist/preview-store.js');
let passed=0;
function test(name,run){run();passed++;console.log('PASS '+name);}
function memory(){const values=new Map();return {getItem:key=>values.get(key)||null,setItem:(key,value)=>values.set(key,value),values};}
function create(s,overrides={}){return s.create({projectId:'commerce',systemId:'checkout',name:'Checkout test preview',branch:'feat/isolated-preview',base:'staging',datasetPolicy:'sanitized',ttlHours:24,owner:'Test owner',...overrides});}

test('the fleet spans three projects, six systems and independent lifecycle states',()=>{
  const s=new Store();
  assert.equal(s.list().length,8);
  assert.equal(new Set(s.list().map(env=>env.projectId)).size,3);
  assert.equal(new Set(s.list().map(env=>env.systemId)).size,6);
  assert.equal(s.list({projectId:'commerce'}).length,4);
  assert.equal(s.list({systemId:'checkout',includeArchived:false}).length,2);
  assert.equal(s.get('checkout-pr-148').activity,'verifying');
  assert.equal(s.get('fulfillment-pr-87').verification.status,'failed');
  assert.equal(s.get('identity-pr-231').verification.status,'passed');
  assert.equal(s.get('notifications-pr-64').state,'suspended');
  assert.equal(s.summary().expiring,1);
  assert.equal(s.summary().archived,1);
  assert.equal(s.get('checkout-pr-139').costPerDay,0);
  assert.ok(Object.values(s.get('checkout-pr-139').capabilities).every(value=>!value));
  assert.match(s.get('identity-pr-231').verification.scenarios[1].name,/Sign in/);
  assert.ok(s.get('identity-pr-231').resources.every(resource=>resource.componentId&&resource.isolated));
});

test('creation requires valid ownership scope and an approved data policy',()=>{
  const s=new Store();
  assert.equal(create(s,{projectId:'customer'}).ok,false);
  assert.equal(create(s,{systemId:'unknown'}).ok,false);
  assert.equal(create(s,{datasetPolicy:'raw-production'}).ok,false);
  assert.equal(create(s,{base:'production'}).ok,false);
  assert.equal(create(s,{ttlHours:0}).ok,false);
  assert.equal(create(s,{branch:'feat/../main'}).ok,false);
  assert.equal(create(s).ok,true);
  assert.equal(create(s).ok,false);
  assert.equal(s.get('unknown'),null);
});

test('provisioning validates isolated data before the complete verification run',()=>{
  const s=new Store();const created=create(s);assert.equal(created.ok,true);const id=created.environment.id;
  const initial=s.get(id);assert.equal(initial.state,'provisioning');assert.equal(initial.dataset.validated,false);
  assert.equal(s.command(id,'verify').ok,false);
  s.tick(19);assert.equal(s.get(id).state,'provisioning');
  s.tick(1);let env=s.get(id);assert.equal(env.state,'ready');assert.equal(env.activity,'verifying');assert.equal(env.dataset.validated,true);assert.equal(env.readyResources,env.resources.length);
  s.tick(47);assert.equal(s.get(id).verification.status,'running');
  s.tick(1);env=s.get(id);assert.equal(env.verification.status,'passed');assert.equal(env.verification.passed,8);assert.equal(env.verification.failed,0);
  assert.equal(env.verification.artifact,env.artifact);assert.equal(env.verification.datasetId,env.dataset.id);assert.equal(env.verification.generation,env.generation);
  assert.ok(env.verification.scenarios.every(scenario=>typeof scenario.evidence==='string'&&scenario.status==='passed'));
});

test('large clock steps preserve provisioning, verification and receipt order',()=>{
  const s=new Store();const id=create(s).environment.id;s.tick(68);
  const env=s.get(id);assert.equal(env.verification.status,'passed');
  assert.equal(env.verification.startedAt,env.createdAt+20);assert.equal(env.verification.completedAt,env.createdAt+68);
  const created=env.events.find(event=>event.type==='environment.created');
  const ready=env.events.find(event=>event.type==='environment.ready');
  const verified=env.events.find(event=>event.type==='verification.passed');
  assert.ok(created.time<ready.time&&ready.time<verified.time);
  assert.throws(()=>s.tick(-1));assert.throws(()=>s.tick(Infinity));
});

test('rebuilding invalidates acceptance and retains the exact prior receipt',()=>{
  const s=new Store();const old=s.get('checkout-pr-152');const original=structuredClone(old.verification);
  assert.equal(s.command(old.id,'rebuild').ok,true);
  let env=s.get(old.id);assert.equal(env.generation,old.generation+1);assert.notEqual(env.artifact,old.artifact);assert.equal(env.verification.status,'invalidated');
  const retained=env.history.find(receipt=>receipt.runId===original.runId);
  assert.equal(retained.status,'passed');assert.equal(retained.artifact,original.artifact);assert.deepEqual(retained.scenarios,original.scenarios);
  s.tick(66);env=s.get(old.id);assert.equal(env.verification.status,'passed');assert.notEqual(env.verification.runId,original.runId);assert.equal(env.verification.artifact,env.artifact);
  assert.deepEqual(env.history.find(receipt=>receipt.runId===original.runId),retained);
});

test('refreshing data creates a distinct generation without changing the artifact',()=>{
  const s=new Store();const before=s.get('identity-pr-231');
  assert.equal(s.command(before.id,'refresh-data').ok,true);
  const during=s.get(before.id);assert.notEqual(during.dataset.id,before.dataset.id);assert.equal(during.artifact,before.artifact);assert.equal(during.dataset.generation,before.dataset.generation+1);assert.equal(during.dataset.validated,false);assert.equal(during.verification.status,'invalidated');
  assert.equal(during.dataset.parentDatasetId,before.dataset.id);
  s.tick(70);const after=s.get(before.id);assert.equal(after.verification.status,'passed');assert.equal(after.verification.datasetId,after.dataset.id);assert.ok(after.history.some(receipt=>receipt.datasetId===before.dataset.id));
});

test('forks pin lineage but create independent resources, leases and evidence',()=>{
  const s=new Store();const parent=s.get('checkout-pr-152');const result=s.command(parent.id,'fork',{name:'Fork for load test',branch:'feat/load-test'});
  assert.equal(result.ok,true);const child=result.environment;
  assert.equal(child.parentId,parent.id);assert.equal(child.artifact,parent.artifact);assert.equal(child.dataset.parentDatasetId,parent.dataset.id);assert.notEqual(child.dataset.id,parent.dataset.id);assert.equal(child.verification.status,'pending');assert.equal(child.history.length,0);
  assert.ok(child.resources.every(resource=>!parent.resources.some(other=>other.id===resource.id||other.resourceName===resource.resourceName)));
  assert.equal(s.command(child.id,'destroy',{confirmed:true}).ok,true);s.tick(8);
  assert.equal(s.get(child.id).state,'destroyed');assert.equal(s.get(parent.id).state,'ready');assert.equal(s.get(parent.id).verification.runId,parent.verification.runId);
});

test('forking a failing artifact retains its behavior until the artifact changes',()=>{
  const s=new Store();const parent=s.get('fulfillment-pr-87');
  assert.equal(parent.verification.status,'failed');
  const fork=s.command(parent.id,'fork',{name:'Reproduce reservation failure'});
  assert.equal(fork.ok,true);assert.equal(fork.environment.artifact,parent.artifact);
  s.tick(68);const failedFork=s.get(fork.environment.id);
  assert.equal(failedFork.verification.status,'failed');assert.equal(failedFork.verification.failed,parent.verification.failed);
  assert.equal(failedFork.artifact,parent.artifact);
  s.command(failedFork.id,'verify',{candidate:'fixed'});s.tick(48);
  const fixedFork=s.get(failedFork.id);assert.equal(fixedFork.verification.status,'passed');assert.notEqual(fixedFork.artifact,parent.artifact);
  assert.equal(s.get(parent.id).verification.status,'failed');assert.equal(s.get(parent.id).artifact,parent.artifact);
});

test('dataset counts and scenario claims follow the actual registered composition',()=>{
  const Catalog=require('../dist/workspace-catalog.js');
  const catalog=new Catalog();const s=new Store({catalog});
  const identity=s.get('identity-pr-231');
  assert.equal(identity.dataset.objects,0);
  const binding=identity.verification.scenarios.find(scenario=>scenario.id==='objects');
  assert.match(binding.name,/bindings/);assert.match(binding.evidence,/No object store is declared/);assert.doesNotMatch(binding.evidence,/Objects stay within/);
  const system=catalog.addSystem({projectId:'customer',name:'Synchronous fixtures',adapters:['Custom']}).system;
  const result=s.create({projectId:'customer',systemId:system.id,name:'Sync preview',branch:'feat/sync',base:'staging',datasetPolicy:'synthetic',ttlHours:8});
  assert.equal(result.ok,true);s.tick(68);const env=s.get(result.environment.id);
  assert.equal(env.dataset.objects,0);
  const retry=env.verification.scenarios.find(scenario=>scenario.id==='redelivery');
  assert.match(retry.name,/synchronous/);assert.match(retry.evidence,/No queue or background worker is declared/);assert.doesNotMatch(retry.evidence,/redelivered work item/);
  const customCatalog={system:id=>id==='empty'?{id:'empty',projectId:'customer',name:'Empty-data fixture',components:[{id:'api',name:'API',kind:'service',provider:'Workers'}],dataset:{rows:0,objects:0}}:null,project:()=>({name:'Customer'})};
  const custom=new Store({catalog:customCatalog});
  const zero=custom.create({projectId:'customer',systemId:'empty',name:'Zero record preview',branch:'feat/empty',base:'staging',datasetPolicy:'synthetic',ttlHours:8}).environment;
  assert.equal(zero.dataset.rows,0);assert.equal(zero.dataset.objects,0);
});

test('a synthetic-only system cannot request an undeclared sanitized source',()=>{
  const Catalog=require('../dist/workspace-catalog.js');
  const catalog=new Catalog();
  const system=catalog.addSystem({projectId:'customer',name:'Unconnected synthetic service',adapters:['Custom']}).system;
  const s=new Store({catalog});
  const config={projectId:'customer',systemId:system.id,name:'Scoped data preview',branch:'feat/data-policy',base:'staging',ttlHours:8};
  const rejected=s.create({...config,datasetPolicy:'sanitized'});
  assert.equal(rejected.ok,false);assert.match(rejected.reason,/only provides a synthetic data baseline/);
  assert.equal(s.list({systemId:system.id}).length,0);
  const allowed=s.create({...config,datasetPolicy:'synthetic'});
  assert.equal(allowed.ok,true);assert.equal(allowed.environment.dataset.mode,'synthetic');
  const existing=s.create({projectId:'commerce',systemId:'checkout',name:'Approved checkout shape',branch:'feat/approved-shape',base:'staging',datasetPolicy:'sanitized',ttlHours:8});
  assert.equal(existing.ok,true);assert.equal(existing.environment.dataset.mode,'sanitized');
});

test('suspension stops active verification and resume collects fresh evidence',()=>{
  const s=new Store();const before=s.get('checkout-pr-148');
  assert.equal(s.command(before.id,'suspend').ok,true);s.tick(100);
  const held=s.get(before.id);assert.equal(held.state,'suspended');assert.equal(held.verification.status,'invalidated');assert.ok(held.resources.every(resource=>resource.status==='suspended'));assert.equal(held.expiresAt,before.expiresAt);
  assert.equal(s.command(before.id,'verify').ok,false);assert.equal(s.command(before.id,'resume').ok,true);
  s.tick(60);const resumed=s.get(before.id);assert.equal(resumed.verification.status,'passed');assert.equal(resumed.generation,before.generation+1);assert.equal(resumed.artifact,before.artifact);assert.notEqual(resumed.verification.runId,before.verification.runId);
});

test('failed evidence remains recorded after a fixed candidate passes',()=>{
  const s=new Store();const failed=s.get('fulfillment-pr-87');assert.equal(failed.verification.failed,2);
  assert.equal(s.command(failed.id,'verify',{candidate:'fixed'}).ok,true);assert.equal(s.get(failed.id).generation,failed.generation+1);
  s.tick(48);const fixed=s.get(failed.id);assert.equal(fixed.verification.status,'passed');assert.notEqual(fixed.artifact,failed.artifact);
  const historical=fixed.history.find(receipt=>receipt.runId===failed.verification.runId);assert.equal(historical.status,'failed');assert.equal(historical.failed,2);assert.deepEqual(historical.scenarios,failed.verification.scenarios);
});

test('extension respects maximum remaining lifetime and expiry tears down only that lease',()=>{
  const s=new Store();const expiring=s.get('search-pr-109');
  assert.equal(s.command(expiring.id,'extend',{hours:1}).ok,true);assert.equal(s.get(expiring.id).expiresAt,expiring.expiresAt+3600);
  assert.equal(s.command(expiring.id,'extend',{hours:168}).ok,false);
  assert.equal(s.command(expiring.id,'extend',{hours:-2}).ok,false);
  const remaining=s.get(expiring.id).remainingSeconds;s.tick(remaining);
  assert.equal(s.get(expiring.id).state,'destroying');assert.equal(s.get(expiring.id).verification.status,'invalidated');
  s.tick(8);const tombstone=s.get(expiring.id);assert.equal(tombstone.state,'destroyed');assert.ok(tombstone.resources.every(resource=>resource.status==='deleted'));assert.ok(tombstone.history.some(receipt=>receipt.status==='passed'));assert.equal(s.command(tombstone.id,'resume').ok,false);
  assert.equal(s.get('identity-pr-231').state,'ready');
});

test('destruction requires concrete confirmation and snapshots cannot mutate the store',()=>{
  const s=new Store();const before=s.get('identity-pr-231');
  before.resources[0].status='deleted';before.dataset.validated=false;
  assert.equal(s.get(before.id).resources[0].status,'ready');assert.equal(s.get(before.id).dataset.validated,true);
  assert.equal(s.command(before.id,'destroy').ok,false);assert.equal(s.command(before.id,'destroy',{confirmed:'true'}).ok,false);
  assert.equal(s.command(before.id,'destroy',{confirmed:true}).ok,true);assert.equal(s.get(before.id).state,'destroying');s.tick(8);assert.equal(s.get(before.id).state,'destroyed');
});

test('persistence resumes operations and rejects mismatched passing receipts',()=>{
  const storage=memory();const a=new Store({storage});const id=create(a).environment.id;a.tick(30);
  const b=new Store({storage});assert.equal(b.get(id).verification.runId,a.get(id).verification.runId);assert.equal(b.time,a.time);b.tick(38);assert.equal(b.get(id).verification.status,'passed');
  const saved=JSON.parse(storage.getItem(Store.STORAGE_KEY));const stored=saved.entries.find(env=>env.id===id);stored.artifact='different';storage.setItem(Store.STORAGE_KEY,JSON.stringify(saved));
  const c=new Store({storage});assert.equal(c.get(id).verification.status,'invalidated');assert.ok(c.get(id).history.some(receipt=>receipt.runId===b.get(id).verification.runId&&receipt.status==='passed'));
  storage.setItem(Store.STORAGE_KEY,'{broken');const d=new Store({storage});assert.equal(d.list().length,8);
});

console.log(`${passed} preview environment semantic checks passed.`);
