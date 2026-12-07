'use strict';
const assert=require('node:assert/strict');
const Store=require('../dist/control-store.js');
const cases=[];
const test=(name,fn)=>cases.push([name,fn]);
const memory=()=>{const data=new Map();return {getItem:k=>data.get(k)||null,setItem:(k,v)=>data.set(k,v),data};};
const create=()=>new Store({storage:memory()});
const cmd=(s,type,id,extra={})=>s.command(type,{id,...extra});
const run=(s,n)=>{for(let i=0;i<n;i++)s.tick(1);};

test('scoped snapshots do not leak other system resources and are detached',()=>{
  const s=create(),snapshot=s.snapshot({systemId:'hiring-platform',projectId:'customer'});
  assert(snapshot.resources.length>3);assert(snapshot.resources.every(r=>r.systemId==='hiring-platform'));
  assert(snapshot.plans.every(p=>p.systemId==='hiring-platform'));snapshot.resources[0].owner='changed';
  assert.notEqual(s.get('resources',snapshot.resources[0].id).owner,'changed');
  assert.equal(s.snapshot({projectId:'commerce',systemId:'hiring-platform'}).resources.length,0);
});
test('exact clearance is consumed once and observed completion follows real model time',()=>{
  const s=create();assert.equal(cmd(s,'plan.apply','cp-hiring-staging').ok,false);
  assert(cmd(s,'plan.approve','cp-hiring-staging').ok);assert(cmd(s,'plan.apply','cp-hiring-staging').ok);
  assert.equal(cmd(s,'plan.apply','cp-hiring-staging').ok,false);run(s,6);
  assert.equal(s.get('plans','cp-hiring-staging').status,'applying');run(s,6);
  const p=s.get('plans','cp-hiring-staging');assert.equal(p.status,'succeeded');assert(p.operation.receipt);
  assert.equal(s.get('resources','res-hiring-edge').diff.length,0);
});
test('state change invalidates clearance and replan creates a different subject',()=>{
  const s=create();cmd(s,'plan.approve','cp-hiring-staging');const old=s.get('plans','cp-hiring-staging').subjectDigest;
  cmd(s,'plan.invalidate','cp-hiring-staging');assert.equal(cmd(s,'plan.apply','cp-hiring-staging').ok,false);
  assert(cmd(s,'plan.prepare','cp-hiring-staging').ok);assert.notEqual(s.get('plans','cp-hiring-staging').subjectDigest,old);
  assert.equal(s.get('plans','cp-hiring-staging').clearance.status,'pending');
});
test('out-of-band drift invalidates a plan even when state serial is unchanged',()=>{
  const s=create();cmd(s,'plan.approve','cp-hiring-staging');const serial=s.get('resources','res-hiring-edge').stateSerial;
  cmd(s,'resource.drift','res-hiring-edge');assert.equal(s.get('resources','res-hiring-edge').stateSerial,serial);
  assert.equal(s.get('plans','cp-hiring-staging').status,'stale');assert.equal(cmd(s,'plan.apply','cp-hiring-staging').ok,false);
});
test('missing or substituted artifact cannot receive clearance or execute',()=>{
  const s=create();cmd(s,'plan.artifact','cp-hiring-staging',{valid:false});cmd(s,'plan.prepare','cp-hiring-staging');
  assert.equal(cmd(s,'plan.approve','cp-hiring-staging').ok,false);assert.equal(cmd(s,'plan.apply','cp-hiring-staging').ok,false);
  cmd(s,'plan.artifact','cp-hiring-staging',{valid:true});cmd(s,'plan.prepare','cp-hiring-staging');assert(cmd(s,'plan.approve','cp-hiring-staging').ok);
});
test('physical alias and externally owned release cannot mutate',()=>{
  const s=create();const result=cmd(s,'resource.plan','res-gmacko-alias');assert(result.ok);assert.equal(result.record.status,'blocked');
  assert.equal(cmd(s,'plan.approve',result.record.id).ok,false);
  cmd(s,'plan.prepare','cp-fulfillment-prod');assert.equal(cmd(s,'plan.approve','cp-fulfillment-prod').ok,false);
});
test('lost provider response retains the target and resolves by readback without another dispatch',()=>{
  const storage=memory();let s=new Store({storage});cmd(s,'plan.scenario','cp-hiring-staging',{mode:'lost_response'});
  cmd(s,'plan.approve','cp-hiring-staging');cmd(s,'plan.apply','cp-hiring-staging');run(s,12);s.save();s=new Store({storage});
  assert.equal(s.get('plans','cp-hiring-staging').status,'unknown');assert.equal(cmd(s,'plan.apply','cp-hiring-staging').ok,false);
  assert.equal(cmd(s,'plan.prepare','cp-hiring-staging').ok,false);assert(cmd(s,'plan.readback','cp-hiring-staging').ok);
  assert.equal(s.get('plans','cp-hiring-staging').status,'succeeded');
  assert.equal(s.snapshot().events.filter(e=>e.type==='operation.claimed'&&e.recordId==='cp-hiring-staging').length,1);
});
test('effectful failure requires separate recovery and preserves original failure',()=>{
  const s=create();cmd(s,'plan.scenario','cp-hiring-staging',{mode:'partial_failure'});cmd(s,'plan.approve','cp-hiring-staging');cmd(s,'plan.apply','cp-hiring-staging');run(s,12);
  assert.equal(s.get('plans','cp-hiring-staging').effects,'applied');assert.equal(cmd(s,'plan.prepare','cp-hiring-staging').ok,false);
  const r=s.snapshot().recoveries.find(x=>x.planId==='cp-hiring-staging');assert(r);
  assert.equal(cmd(s,'recovery.execute',r.id).ok,false);cmd(s,'recovery.plan',r.id);cmd(s,'recovery.authorize',r.id);cmd(s,'recovery.execute',r.id);run(s,16);
  assert.equal(s.get('recoveries',r.id).status,'recovered');assert.equal(s.get('plans','cp-hiring-staging').status,'failed');
  assert.equal(s.get('plans','cp-hiring-staging').recoveryStatus,'recovered');assert.equal(s.get('resources','res-hiring-scheduler').diff.length,0);
});
test('recovery pins the baseline and cannot pass incompatible data',()=>{
  const s=create();cmd(s,'recovery.plan','rc-hiring-na');cmd(s,'recovery.authorize','rc-hiring-na');cmd(s,'recovery.execute','rc-hiring-na');run(s,16);
  assert.equal(s.get('resources','res-hiring-na').desired.version,'71e90ac');assert.equal(s.get('resources','res-hiring-na-route').observed.candidatePercent,0);
  const bad=create();cmd(bad,'recovery.incompatible','rc-hiring-na');cmd(bad,'recovery.plan','rc-hiring-na');assert.equal(cmd(bad,'recovery.authorize','rc-hiring-na').ok,false);
});
test('stalled target does not starve independent work or events',()=>{
  const s=create();cmd(s,'runtime.stall','');cmd(s,'plan.approve','cp-hiring-staging');cmd(s,'plan.apply','cp-hiring-staging');run(s,12);
  assert.equal(s.get('plans','cp-hiring-staging').status,'succeeded');assert.equal(s.get('runners','runner-events').queued,0);
  assert.equal(s.snapshot().summary.eventLagSeconds,0);assert.equal(s.get('runners','runner-cf').status,'degraded');
});
test('preflight remains explicitly simulated, including missing capabilities',()=>{
  const s=create();cmd(s,'provider.preflight','cf-native');cmd(s,'provider.preflight','alchemy');run(s,4);
  assert.equal(s.get('providers','cf-native').status,'checked');assert.equal(s.get('providers','alchemy').status,'blocked');
  assert(s.snapshot().providers.every(p=>p.simulated&&p.qualification==='Prototype only'));
});
test('expired clearances and malformed storage fail conservatively',()=>{
  const s=create();cmd(s,'plan.approve','cp-hiring-staging');run(s,91);assert.equal(cmd(s,'plan.apply','cp-hiring-staging').ok,false);
  const storage=memory();storage.setItem('flightdeck-control-v1','{"version":1,"plans":[{}]}');const restored=new Store({storage});assert.equal(restored.snapshot().plans.length,4);
  for(let i=0;i<200;i++)cmd(restored,'runtime.stall','');assert(restored.snapshot().events.length<=160);
});
let passed=0;for(const [name,fn]of cases){try{fn();console.log('PASS '+name);passed++;}catch(error){console.error('FAIL '+name);throw error;}}
console.log(`Control-plane prototype: ${passed}/${cases.length} passed.`);
