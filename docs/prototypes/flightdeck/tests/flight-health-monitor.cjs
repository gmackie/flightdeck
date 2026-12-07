'use strict';
const assert = require('node:assert/strict');
const FlightdeckHealthMonitor = require('../dist/flight-health-monitor.js');

let checks = 0;
function check(name, fn) {
  fn(); checks += 1; console.log('ok ' + checks + ' - ' + name);
}
function fixture({status = 'succeeded', startedAt = 0, epoch = 1, time = 500} = {}) {
  const run = {id:'flight-test-1',systemId:'payments',artifact:{digest:'sha256:candidate-1'},legs:[{id:'production',kind:'deploy',target:'production / EU',attempt:1,status,startedAt,executionEpoch:epoch}]};
  const runs = [run];
  const store = {time,runs:()=>JSON.parse(JSON.stringify(runs)).map(r=>({...r,clock:store.time}))};
  const monitor = new FlightdeckHealthMonitor({flightPlans:store,now:()=>100000 + store.time * 1000});
  const current = (id = run.id)=>{const r=store.runs().find(x=>x.id===id);return {r,l:r.legs[0]};};
  const read = id=>{const {r,l}=current(id);return monitor.snapshot(r,l);};
  const sample = (seconds=1)=>{for(let i=0;i<seconds;i++){store.time++;monitor.tick();}};
  const mode = value=>{const {r,l}=current();return monitor.setMode(r,l,value);};
  return {run,runs,store,monitor,current,read,sample,mode};
}

check('collection begins in this browser session with no invented history',()=>{
  const f=fixture();
  assert.equal(f.read().status,'unavailable');
  assert.equal(f.read().observedAt,null);
  assert.ok(f.read().metrics.every(m=>m.series.length===0&&m.samples===0));
  f.monitor.tick();
  const s=f.read();
  assert.equal(s.observedAt,500);
  assert.equal(s.observedAtWall,600000);
  assert.equal(s.metrics[0].series.length,1);
  assert.equal(s.metrics[0].series[0].time,500);
  assert.equal(s.metrics[0].windowSeconds,0);
  assert.equal(s.status,'inconclusive');
});

check('repeated refreshes produce at most one request batch per simulation tick',()=>{
  const f=fixture();
  for(let i=0;i<20;i++)f.monitor.tick();
  assert.equal(f.read().requests,24);
  assert.equal(f.read().metrics[0].series.length,1);
  f.sample(1);
  for(let i=0;i<20;i++)f.monitor.tick();
  assert.equal(f.read().requests,48);
  assert.equal(f.read().metrics[0].series.length,2);
});

check('request count alone cannot qualify an incomplete observation window',()=>{
  const f=fixture();f.monitor.tick();f.sample(8);
  const s=f.read();
  assert.ok(s.requests>=200);
  assert.ok(s.metrics.every(m=>m.windowSeconds<15&&m.verdict==='inconclusive'));
  assert.equal(s.status,'inconclusive');
});

check('low traffic stays inconclusive through an entire retained window',()=>{
  const f=fixture();assert.equal(f.mode('low').ok,true);f.monitor.tick();f.sample(60);
  const s=f.read();
  assert.equal(s.scenario,'low');
  assert.ok(s.metrics.every(m=>m.windowSeconds>=15&&m.samples<200&&m.verdict==='inconclusive'));
  assert.equal(s.status,'inconclusive');
});

check('stale collection retains exact last values while blocking qualification',()=>{
  const f=fixture();f.monitor.tick();f.sample(16);const before=f.read();
  assert.ok(before.metrics.every(m=>m.samples>=200));
  assert.equal(f.mode('stale').ok,true);f.sample(60);const after=f.read();
  assert.equal(after.status,'stale');
  assert.equal(after.observedAt,before.observedAt);
  assert.equal(after.observedAtWall,before.observedAtWall);
  assert.equal(after.freshnessSeconds,60);
  assert.equal(after.requests,before.requests);
  assert.deepEqual(after.metrics.map(m=>m.value),before.metrics.map(m=>m.value));
  assert.deepEqual(after.metrics.map(m=>m.series),before.metrics.map(m=>m.series));
  assert.ok(after.metrics.every(m=>m.verdict==='stale'));
});

check('a collector that stops ticking becomes stale without a mode command',()=>{
  const f=fixture();f.monitor.tick();f.sample(16);const before=f.read();
  f.store.time+=9;
  const after=f.read();
  assert.equal(after.scenario,'live');
  assert.equal(after.status,'stale');
  assert.deepEqual(after.metrics.map(m=>m.value),before.metrics.map(m=>m.value));
});

check('a complete regression window breaches the runtime policy',()=>{
  const f=fixture();f.mode('regression');f.monitor.tick();f.sample(16);
  const s=f.read();
  assert.equal(s.status,'fail');
  assert.ok(s.metrics.find(m=>m.id==='errors').value>.5);
  assert.ok(s.metrics.find(m=>m.id==='latency').value>500);
  assert.ok(s.metrics.every(m=>m.verdict==='fail'));
  assert.match(s.reason,/breaches/);
});

check('p99 is computed from request observations rather than averaged point percentiles',()=>{
  const f=fixture({time:15});
  const points=[{time:0,requests:50,errors:0,latencies:Array.from({length:50},(_,i)=>i+1)},{time:15,requests:50,errors:1,latencies:Array.from({length:50},(_,i)=>i+51)}];
  const value=f.monitor.aggregate({points},15);
  assert.equal(value.p99,99);
  assert.equal(value.requests,100);
  assert.equal(value.errors,1);
  assert.equal(value.errorRate,1);
  assert.deepEqual(points[0].latencies,Array.from({length:50},(_,i)=>i+1),'percentile must not reorder stored observations');
});

check('a small error-rate threshold breach cannot round down into a pass',()=>{
  const f=fixture({time:15});f.monitor.tick();
  const record=[...f.monitor.records.values()][0];
  record.points=[{time:0,requests:200,errors:1,latencies:Array(200).fill(200)},{time:15,requests:199,errors:1,latencies:Array(199).fill(200)}];
  const s=f.read(),error=s.metrics.find(m=>m.id==='errors');
  assert.equal(error.value,2/399*100);
  assert.ok(error.value>.5&&error.value<.505);
  assert.equal(error.errorCount,2);
  assert.equal(error.verdict,'fail');
  assert.equal(s.status,'fail');
});

check('a new attempt starts a new artifact-bound window',()=>{
  const f=fixture();f.monitor.tick();f.sample(16);const old=f.read(),oldRecord=[...f.monitor.records.values()][0];
  const originalPoints=oldRecord.points.length;
  f.run.legs[0].attempt=2;f.run.legs[0].executionEpoch=2;f.run.legs[0].startedAt=++f.store.time;f.run.artifact.digest='sha256:candidate-2';
  assert.equal(f.read().status,'unavailable');
  assert.equal(f.read().artifactDigest,'sha256:candidate-2');
  f.monitor.tick();const next=f.read();
  assert.equal(next.attempt,2);assert.equal(next.requests,24);assert.equal(next.metrics[0].windowSeconds,0);
  assert.equal(next.metrics[0].artifactDigest,'sha256:candidate-2');
  assert.equal(oldRecord.points.length,originalPoints);
  assert.notEqual(next.artifactDigest,old.artifactDigest);
});

check('recovery observes its baseline in a separate window and preserves candidate failure',()=>{
  const f=fixture({status:'failed'});f.monitor.tick();f.sample(16);assert.equal(f.read().status,'fail');
  const candidate=[...f.monitor.records.values()][0],candidateAt=candidate.observedAt;
  f.run.legs[0].status='rolling_back';f.run.legs[0].rollback={id:'recovery-test',status:'running',restoreDigest:'sha256:baseline'};
  f.sample(4);assert.equal(f.read().status,'inconclusive');assert.equal(candidate.observedAt,candidateAt);
  f.run.legs[0].status='rolled_back';f.run.legs[0].rollback.status='recovered';
  assert.equal(f.read().status,'unavailable');
  f.sample(1);const baseline=f.read();
  assert.equal(baseline.cohort,'Recovered baseline');assert.equal(baseline.artifactDigest,'sha256:baseline');
  assert.equal(baseline.requests,24);assert.equal(baseline.metrics[0].windowSeconds,0);
  assert.equal(candidate.artifactDigest,'sha256:candidate-1');assert.equal(candidate.observedAt,candidateAt);
});

check('a newer target epoch stops collection for an old deployment',()=>{
  const f=fixture();f.monitor.tick();f.sample(16);const before=f.read();
  f.runs.unshift({id:'flight-test-2',systemId:'payments',artifact:{digest:'sha256:new-candidate'},legs:[{...f.run.legs[0],executionEpoch:2,startedAt:f.store.time}]});
  f.sample(1);const old=f.read(),fresh=f.read('flight-test-2');
  assert.equal(old.isCurrent,false);assert.equal(old.historical,true);assert.equal(old.status,'stale');
  assert.equal(old.observedAt,before.observedAt);assert.equal(fresh.isCurrent,true);assert.equal(fresh.requests,24);
  assert.equal(fresh.artifactDigest,'sha256:new-candidate');
});

check('a stale caller epoch cannot claim current target ownership',()=>{
  const f=fixture();f.monitor.tick();const {r,l}=f.current();
  f.run.legs[0].executionEpoch=2;
  const old=f.monitor.snapshot(r,l);
  assert.equal(old.isCurrent,false);assert.equal(old.status,'stale');
});

check('unknown provider outcomes cannot qualify even with healthy retained readings',()=>{
  const f=fixture();f.monitor.tick();f.sample(16);const before=f.read();
  f.run.legs[0].status='unknown';f.sample(1);const unknown=f.read();
  assert.equal(unknown.status,'inconclusive');assert.ok(unknown.metrics.every(m=>m.verdict==='inconclusive'));
  assert.equal(unknown.observedAt,before.observedAt);
  assert.match(unknown.reason,/unresolved/);
  f.run.legs[0].status='reconciling';f.sample(1);assert.equal(f.read().status,'inconclusive');
});

check('undispatched legs collect no samples and independent targets do not block each other',()=>{
  const f=fixture({startedAt:null,epoch:null,status:'waiting'});f.monitor.tick();f.sample(20);
  assert.equal(f.read().requests,0);assert.equal(f.read().status,'unavailable');
  f.run.legs[0].startedAt=f.store.time;f.run.legs[0].executionEpoch=1;f.run.legs[0].status='succeeded';
  f.runs.unshift({id:'flight-other-target',systemId:'payments',artifact:{digest:'sha256:na'},legs:[{...f.run.legs[0],target:'production / NA',executionEpoch:99}]});
  f.sample(1);
  assert.equal(f.read().isCurrent,true);assert.equal(f.read('flight-other-target').isCurrent,true);
  assert.equal(f.read().requests,24);assert.equal(f.read('flight-other-target').requests,24);
});

console.log('\n' + checks + ' health-monitor semantic checks passed.');
