const assert = require('node:assert/strict');
const Simulation = require('../dist/live-simulation.js');
const results = [];
function test(name,fn){try{fn();results.push({name,passed:true});console.log('PASS '+name);}catch(error){results.push({name,passed:false,error:error.message});console.error('FAIL '+name+'\n'+error.stack);process.exitCode=1;}}

test('Initial frame has active work, pending verdicts and populated metric history',()=>{
  const s=new Simulation().snapshot();
  assert.equal(s.preview.status,'running');assert.equal(s.preview.passed,0);
  assert.equal(s.preview.scenarios[0].status,'running');assert.equal(s.preview.scenarios[1].status,'pending');
  assert.equal(s.rollout.series.length,46);assert.ok(s.nodes.some(n=>n.active));
});

test('Fixed candidate survives a lost response with one invoice and one notification',()=>{
  const sim=new Simulation();sim.advance(22);assert.equal(sim.snapshot().preview.fault.type,'lost-response');
  sim.advance(50);const s=sim.snapshot();assert.equal(s.preview.status,'passed');assert.equal(s.preview.passed,8);
  assert.equal(s.preview.evidence.invoiceCount,1);assert.equal(s.preview.evidence.notificationCount,1);assert.equal(s.preview.evidence.deliveryAttempts,2);
});

test('Broken candidate exposes two distinct side-effect receipts and fails relevant scenarios',()=>{
  const sim=new Simulation({candidate:'broken'});sim.advance(36);
  assert.equal(sim.snapshot().preview.evidence.notificationCount,2);assert.equal(sim.snapshot().preview.evidence.receipts.length,2);assert.ok(sim.snapshot().traces.some(t=>t.time===36&&t.spans.some(s=>s.name==='notification.send · duplicate'&&s.status==='error')));
  sim.advance(36);const p=sim.snapshot().preview;assert.equal(p.status,'failed');assert.equal(p.failed,2);assert.equal(p.claims.find(c=>c.id==='one-notification').status,'failed');
});

test('Operator faults change dependency behavior and retained isolation evidence',()=>{
  const sim=new Simulation();sim.advance(12);sim.command('inject-fault','db-latency');
  assert.ok(sim.snapshot().nodes.find(n=>n.id==='orders').latencyMs>150);
  sim.command('inject-fault','queue-delay');assert.equal(sim.snapshot().nodes.find(n=>n.id==='consumer').status,'interrupted');
  sim.command('inject-fault','tenant-leak');sim.command('heal-fault');sim.advance(60);
  assert.equal(sim.snapshot().preview.status,'failed');assert.equal(sim.snapshot().preview.claims.find(c=>c.id==='tenant-scope').status,'failed');
});

test('Each exposure stage requires new allocation convergence and fresh coverage',()=>{
  const sim=new Simulation();assert.equal(sim.command('advance-rollout').ok,false);sim.advance(40);
  assert.equal(sim.snapshot().rollout.gate.status,'passed');sim.command('advance-rollout');
  let r=sim.snapshot().rollout;assert.equal(r.desired,25);assert.equal(r.observed,9.8);assert.equal(r.window.elapsed,0);
  sim.advance(9);r=sim.snapshot().rollout;assert.equal(r.observed,25);assert.equal(r.state,'observing');assert.equal(sim.command('advance-rollout').ok,false);
  sim.advance(59);assert.equal(sim.snapshot().rollout.gate.status,'passed');assert.equal(sim.snapshot().rollout.stageHistory.length,1);
});

test('Regression causes a policy hold and recovery converges independently of its target',()=>{
  const sim=new Simulation();sim.command('inject-regression');sim.advance(4);
  assert.equal(sim.snapshot().rollout.state,'degraded');assert.ok(sim.snapshot().rollout.metrics.green.errorRate>.5);
  sim.command('rollback');let r=sim.snapshot().rollout;assert.equal(r.desired,0);assert.ok(r.observed>0);
  sim.advance(7);r=sim.snapshot().rollout;assert.ok(r.observed>0);assert.equal(r.recoverySteps[2].status,'verified');
  sim.advance(15);r=sim.snapshot().rollout;assert.equal(r.state,'recovered');assert.equal(r.observed,0);assert.equal(r.completedWrites,'Preserved');assert.ok(r.recoverySteps.every(x=>x.status==='verified'));
});

test('Pause freezes all simulation time and snapshots cannot mutate engine state',()=>{
  const sim=new Simulation();sim.advance(12);sim.command('pause');const before=sim.snapshot();sim.advance(100);
  assert.deepEqual(sim.snapshot(),before);const copy=sim.snapshot();copy.preview.status='invented';assert.equal(sim.snapshot().preview.status,'running');
});

test('Terminal runs retain their verdicts and new runs receive distinct IDs and generations',()=>{
  const sim=new Simulation({candidate:'broken'});sim.advance(72);const old=sim.snapshot().preview;
  sim.command('set-candidate','fixed');const p=sim.snapshot().preview;assert.notEqual(p.runId,old.runId);assert.ok(p.generation>old.generation);assert.equal(p.history[0].status,'failed');assert.equal(p.history[0].candidateDigest,'7dd32e1');assert.equal(p.passed,0);
});

test('Fixed-step output is deterministic across time partitioning',()=>{
  const a=new Simulation(),b=new Simulation();a.advance(70);for(let i=0;i<140;i++)b.advance(.5);
  assert.deepEqual(a.snapshot(),b.snapshot());
});

test('Trace templates follow readiness, pre-submit checkout and active scenario semantics',()=>{
  const sim=new Simulation();let s=sim.snapshot();assert.equal(s.traces[0].scenario,'isolation-ready');assert.ok(s.traces[0].spans.some(x=>x.name==='preview.readiness'));
  sim.advance(12);s=sim.snapshot();assert.equal(s.preview.evidence.invoiceCount,0);assert.ok(s.traces.every(t=>t.spans.every(span=>!/^INSERT|^receipt\.enqueue|^notification\.send/.test(span.name))));
  sim.advance(60);s=sim.snapshot();for(const id of ['objects','tenant-boundary','load'])assert.ok(s.traces.some(t=>t.scenario===id),'Missing trace for '+id);
  const tenant=s.traces.find(t=>t.scenario==='tenant-boundary');assert.ok(tenant.spans.some(span=>span.name==='403 response · expected'));
  const load=s.traces.find(t=>t.scenario==='load');assert.ok(load.spans.some(span=>span.name==='pricing + inventory · read only'));
});

test('Every fixed and broken scenario has its own sampled trace by completion',()=>{
  for(const candidate of ['fixed','broken']){
    const sim=new Simulation({candidate});sim.advance(72);const s=sim.snapshot();
    for(const scenario of s.preview.scenarios){
      const matches=s.traces.filter(t=>t.runId===s.preview.runId&&t.scenario===scenario.id);
      assert.ok(matches.length>0,candidate+' missing '+scenario.id);
      assert.ok(matches.every(t=>t.time>=scenario.start&&t.time<scenario.end),'Trace outside active interval: '+scenario.id);
    }
  }
});

test('Fault boundaries immediately produce relevant traces without contaminating object/readiness samples',()=>{
  const sim=new Simulation();sim.advance(22);let s=sim.snapshot();
  assert.ok(s.traces.some(t=>t.time===22&&t.scenario==='idempotency'&&t.spans.some(x=>x.name==='response dropped')));
  sim.advance(8);s=sim.snapshot();const objectTrace=s.traces.find(t=>t.time===30&&t.scenario==='objects');
  assert.ok(objectTrace);assert.equal(objectTrace.expectedFault,false);assert.equal(objectTrace.status,'ok');
  const initial=new Simulation();initial.command('inject-fault','lost-response');
  const readiness=initial.snapshot().traces[0];assert.equal(readiness.scenario,'isolation-ready');assert.equal(readiness.expectedFault,false);
  assert.ok(initial.snapshot().traces.every(t=>t.scenario==='isolation-ready'));
});

test('Archived verdicts retain complete cloned evidence and scenario substantiation',()=>{
  const sim=new Simulation({candidate:'broken'});sim.advance(72);const old=sim.snapshot().preview;
  sim.command('set-candidate','fixed');const archived=sim.snapshot().preview.history[0];
  for(const field of ['evidence','claims','markers','violations','scenarios'])assert.deepEqual(archived[field],old[field]);
  assert.equal(archived.evidence.receipts.length,2);assert.equal(archived.scenarios.filter(x=>x.status==='failed').length,2);
  const detached=sim.snapshot();detached.preview.history[0].evidence.notificationCount=999;
  sim.advance(72);assert.equal(sim.snapshot().preview.history[0].evidence.notificationCount,2);
});

console.log(`${results.filter(r=>r.passed).length}/${results.length} simulation invariants passed`);
