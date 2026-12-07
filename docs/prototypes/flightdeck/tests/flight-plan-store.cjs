'use strict';
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const Store=require('../dist/flight-plan-store.js');
let passed=0;
const test=(name,fn)=>{fn();passed++;console.log('PASS '+name);};
const memory=()=>{const data=new Map();return {getItem:k=>data.get(k)||null,setItem:(k,v)=>data.set(k,v),data};};
const fresh=()=>new Store({seed:false});
function start(s,plan='gmacko',scenario='healthy'){const x=s.createRun(plan,{scenario});assert.equal(x.ok,true,x.reason);return x.runId;}
function until(s,id,predicate,max=600){for(let i=0;i<max;i++){const r=s.run(id);if(predicate(r))return r;s.tick(1);}assert.fail('Did not reach expected state: '+s.run(id).legs.map(l=>l.id+'='+l.status+'/'+l.clearance.status).join(', '));}
function approve(s,id,legId='prod-eu',actor='Demo operator'){const l=s.run(id).legs.find(l=>l.id===legId);return s.command(id,'approve-clearance',{legId,actor,expectedBinding:l.clearance.binding});}
function finish(s,id){for(let i=0;i<700;i++){const r=s.run(id);if(['succeeded','failed','rolled_back'].includes(r.status))return r;for(const l of r.legs)if(l.clearance.status==='needs_approval')assert.equal(approve(s,id,l.id).ok,true);s.tick(1);}assert.fail('Flight did not terminate');}
function mutatePlan(s,fn){const p=s.plan('gmacko');fn(p);const x=s.saveDraft('gmacko',p);assert.equal(x.ok,true,x.reason);assert.equal(s.publishDraft('gmacko').ok,true);}

test('reference fixtures separate historical build failure from a later deployed artifact',()=>{
 const s=new Store(),old=s.run('flight-gmacko-41'),active=s.run('flight-gmacko-42');
 assert.equal(old.status,'failed');assert.equal(old.artifact,null);assert.equal(old.legs.find(l=>l.id==='release').startedAt,null);
 assert.equal(active.legs.find(l=>l.id==='build').status,'succeeded');assert.ok(active.artifact.published);
 assert.equal(active.legs.find(l=>l.id==='prod-eu').status,'succeeded');assert.equal(active.legs.find(l=>l.id==='prod-na').status,'failed');
 assert.equal(s.run('flight-commerce-27').status,'running');assert.equal(s.run('flight-hiring-18').status,'awaiting_clearance');
 assert.equal(s.runs({systemId:'unknown'}).length,0);assert.equal(s.plans({projectId:'commerce'}).length,1);
});

test('healthy flight observes all components and promotes identical descriptor bytes',()=>{
 const s=fresh(),id=start(s);const before=until(s,id,r=>r.legs.some(l=>l.clearance.status==='needs_approval'));
 assert.equal(before.legs.find(l=>l.id==='prod-eu').startedAt,null);assert.equal(before.legs.find(l=>l.id==='prod-na').startedAt,null);
 const done=finish(s,id);assert.equal(done.status,'succeeded');
 const digest='sha256:'+crypto.createHash('sha256').update(done.artifact.content).digest('hex');assert.equal(done.artifact.digest,digest);assert.equal(done.artifact.byteLength,Buffer.byteLength(done.artifact.content));
 assert.ok(done.legs.filter(l=>['deploy','publish','release'].includes(l.kind)).every(l=>l.components.every(c=>c.receipt.digest===digest)));
 assert.equal(done.artifact.kind,'System descriptor');assert.match(done.artifact.attestation,/Synthetic/);
 assert.ok(done.legs.filter(l=>l.dependsOn.length).every(l=>l.clearance.decision&&l.clearance.consumedBinding===l.clearance.decision.binding));
 done.legs[0].status='failed';assert.equal(s.run(id).legs[0].status,'succeeded');
});

test('manual clearances require current reviewed binding and authorized distinct reviewers',()=>{
 const s=fresh();mutatePlan(s,p=>p.legs.find(l=>l.id==='prod-eu').clearance.requiredApprovals=2);const id=start(s);
 until(s,id,r=>r.legs.find(l=>l.id==='prod-eu').clearance.status==='needs_approval');
 assert.equal(s.command(id,'approve-clearance',{legId:'prod-eu'}).ok,false);
 assert.equal(s.command(id,'approve-clearance',{legId:'prod-eu',expectedBinding:'old'}).ok,false);
 assert.equal(approve(s,id,'prod-eu','Unknown reviewer').ok,false);assert.equal(approve(s,id).ok,true);
 assert.equal(s.run(id).legs.find(l=>l.id==='prod-eu').clearance.status,'needs_approval');assert.equal(approve(s,id).ok,false);
 assert.equal(approve(s,id,'prod-eu','Release steward').ok,true);s.tick(1);assert.equal(s.run(id).legs.find(l=>l.id==='prod-eu').status,'running');
});

test('stale, under-sampled, failed or expired evidence cannot receive a clearance',()=>{
 const s=fresh(),id=start(s);until(s,id,r=>r.legs.find(l=>l.id==='prod-eu').clearance.status==='needs_approval');
 const original=s.run(id).legs.find(l=>l.id==='prod-eu').clearance.binding;
 assert.equal(s.command(id,'set-telemetry',{legId:'prod-eu',mode:'low'}).ok,true);assert.equal(approve(s,id).ok,false);
 assert.equal(s.command(id,'set-telemetry',{legId:'prod-eu',mode:'stale'}).ok,true);assert.equal(approve(s,id).ok,false);
 assert.equal(s.command(id,'refresh-evidence',{legId:'prod-eu'}).ok,true);s.tick(15);
 assert.notEqual(s.run(id).legs.find(l=>l.id==='prod-eu').clearance.binding,original);
 assert.equal(s.command(id,'approve-clearance',{legId:'prod-eu',expectedBinding:original}).ok,false);
 assert.equal(s.command(id,'hold').ok,true);s.tick(46);assert.equal(approve(s,id).ok,false);
 assert.equal(s.run(id).legs.find(l=>l.id==='prod-eu').startedAt,null);
 const f=fresh();mutatePlan(f,p=>p.legs.find(l=>l.id==='prod-eu').clearance.checks.find(c=>c.id==='health').threshold='Errors ≤ 0.1%');const fid=start(f);f.tick(160);
 const gate=f.run(fid).legs.find(l=>l.id==='prod-eu');assert.equal(gate.clearance.checks.find(c=>c.id==='health').status,'fail');assert.equal(approve(f,fid).ok,false);assert.equal(gate.startedAt,null);
});

test('granted clearance is revoked before dispatch if its evidence source becomes stale',()=>{
 const s=fresh(),id=start(s);until(s,id,r=>r.legs.find(l=>l.id==='prod-eu').clearance.status==='needs_approval');assert.equal(approve(s,id).ok,true);
 assert.equal(s.command(id,'set-telemetry',{legId:'prod-eu',mode:'stale'}).ok,true);s.tick(1);
 const l=s.run(id).legs.find(l=>l.id==='prod-eu');assert.equal(l.startedAt,null);assert.equal(l.clearance.decision,null);assert.ok(l.clearance.decisions.some(d=>d.status==='revoked'));
});

test('published revisions are immutable execution snapshots and validate their graph',()=>{
 const s=fresh(),id=start(s);const original=s.run(id).planRevision;mutatePlan(s,p=>{p.name='Revised Gmacko';p.legs.find(l=>l.id==='prod-na').strategy='canary';p.sourcePackages[0].ref='release/v2';});
 assert.notEqual(s.plan('gmacko').revisionId,original);assert.equal(s.run(id).planRevision,original);assert.equal(s.run(id).planSnapshot.legs.find(l=>l.id==='prod-na').strategy,'blue-green');
 const next=start(s);assert.equal(s.run(next).revision,2);assert.equal(s.run(next).sourcePackages[0].ref,'release/v2');
 const bad=s.plan('gmacko');bad.legs[0].dependsOn=['publish'];assert.equal(s.saveDraft('gmacko',bad).ok,false);
 const unsupported=s.plan('gmacko');unsupported.legs[1].clearance.checks[0].id='ai-feels-safe';assert.equal(s.saveDraft('gmacko',unsupported).ok,false);
 const uncapped=s.plan('gmacko');uncapped.maxConcurrentLegs=100;assert.equal(s.saveDraft('gmacko',uncapped).ok,false);
});

test('DAG fan-out and joins require all predecessors and respect concurrency limits',()=>{
 const s=fresh();mutatePlan(s,p=>{const eu=p.legs.find(l=>l.id==='prod-eu'),na=p.legs.find(l=>l.id==='prod-na');eu.clearance.mode='auto';na.dependsOn=['staging'];p.legs.find(l=>l.id==='publish').dependsOn=['prod-eu','prod-na'];p.maxConcurrentLegs=2;});
 const id=start(s);let parallel=false;
 for(let i=0;i<300;i++){const r=s.run(id);const active=r.legs.filter(l=>l.status==='running');assert.ok(active.length<=2);for(const l of active)assert.ok(l.components.filter(c=>c.status==='running').length<=l.parallelism);if(active.some(l=>l.id==='prod-eu')&&active.some(l=>l.id==='prod-na'))parallel=true;const publish=r.legs.find(l=>l.id==='publish');if(publish.startedAt!=null)assert.ok(r.legs.filter(l=>['prod-eu','prod-na'].includes(l.id)).every(l=>l.status==='succeeded'));if(r.status==='succeeded')break;s.tick(1);}
 assert.equal(parallel,true);assert.equal(s.run(id).status,'succeeded');
});

test('regional recovery restores that region checkpoint while preserving EU and failure history',()=>{
 const s=fresh(),id=start(s,'gmacko','regional-failure'),failed=finish(s,id),eu=failed.legs.find(l=>l.id==='prod-eu'),na=failed.legs.find(l=>l.id==='prod-na');
 assert.equal(failed.status,'failed');assert.notEqual(na.checkpoint.digest,eu.checkpoint.digest);assert.notEqual(na.checkpoint.digest,failed.artifact.digest);
 assert.equal(s.command(id,'retry-leg',{legId:'prod-na',expectedAttempt:1}).ok,false);
 assert.equal(s.command(id,'rollback-leg',{legId:'prod-na'}).ok,true);assert.equal(s.run(id).status,'recovering');s.tick(6);
 const recovered=s.run(id),region=recovered.legs.find(l=>l.id==='prod-na');assert.equal(recovered.status,'rolled_back');assert.equal(region.rollback.restoreDigest,na.checkpoint.digest);assert.equal(region.history[0].status,'failed');assert.deepEqual(recovered.legs.find(l=>l.id==='prod-eu'),eu);
 assert.equal(s.command(id,'retry-leg',{legId:'prod-na',expectedAttempt:0}).ok,false);assert.equal(s.command(id,'retry-leg',{legId:'prod-na',expectedAttempt:1}).ok,true);
 const retried=s.run(id).legs.find(l=>l.id==='prod-na');assert.equal(retried.attempt,2);assert.equal(retried.clearance.decision,null);assert.equal(retried.clearance.consumedAt,null);assert.equal(finish(s,id).status,'succeeded');
 assert.ok(s.run(id).legs.find(l=>l.id==='prod-na').history.some(h=>h.status==='failed'));
});

test('retrying a failed build creates a new attempt and leaves the failure auditable',()=>{
 const s=fresh(),id=start(s,'gmacko','build-failure');assert.equal(finish(s,id).status,'failed');assert.equal(s.command(id,'retry-leg',{legId:'build'}).ok,false);assert.equal(s.command(id,'retry-leg',{legId:'build',expectedAttempt:1}).ok,true);
 assert.equal(s.command(id,'retry-leg',{legId:'build',expectedAttempt:1}).ok,false);const r=finish(s,id);assert.equal(r.status,'succeeded');const b=r.legs.find(l=>l.id==='build');assert.equal(b.attempt,2);assert.equal(b.history[0].status,'failed');assert.equal(b.history[0].components.find(c=>c.status==='failed').receipt.attempt,1);
});

test('hold, resume and cancellation stop dispatch without rewriting successful outcomes',()=>{
 const s=fresh(),id=start(s);until(s,id,r=>r.legs.find(l=>l.id==='staging').status==='running');assert.equal(s.command(id,'hold').ok,true);const held=s.run(id).legs;s.tick(40);assert.deepEqual(s.run(id).legs,held);assert.equal(s.command(id,'resume').ok,true);s.tick(1);assert.equal(s.command(id,'cancel').ok,true);
 const cancelled=s.run(id);assert.equal(cancelled.status,'cancelled');assert.equal(cancelled.legs.find(l=>l.id==='release').status,'succeeded');const snapshot=cancelled.legs;s.tick(100);assert.deepEqual(s.run(id).legs,snapshot);assert.equal(s.command(id,'resume').ok,false);
});

test('restored active operations require a separate provider readback before recovery',()=>{
 const storage=memory(),s=new Store({storage,seed:false}),id=start(s);until(s,id,r=>r.legs.find(l=>l.id==='staging').status==='running');s.tick(7);
 const restored=new Store({storage,seed:false});assert.equal(restored.run(id).status,'held');assert.equal(restored.run(id).legs.find(l=>l.id==='staging').status,'unknown');assert.equal(restored.command(id,'resume').ok,false);assert.equal(restored.command(id,'rollback-leg',{legId:'staging'}).ok,false);
 assert.equal(restored.command(id,'resolve-outcome',{legId:'staging'}).ok,true);assert.equal(restored.run(id).legs.find(l=>l.id==='staging').status,'reconciling');assert.equal(restored.command(id,'cancel').ok,false);restored.tick(4);
 const l=restored.run(id).legs.find(l=>l.id==='staging');assert.equal(l.status,'failed');assert.equal(l.readback.status,'observed');assert.match(l.readback.observation.source,/Independent/);assert.ok(Object.keys(l.readback.observation.components).length>0);assert.equal(restored.command(id,'rollback-leg',{legId:'staging'}).ok,true);restored.tick(6);assert.equal(restored.run(id).status,'rolled_back');
});

test('same target is fenced while failed partial deployment awaits recovery',()=>{
 const s=fresh(),failed=start(s,'gmacko','regional-failure');finish(s,failed);const next=start(s);until(s,next,r=>r.legs.find(l=>l.id==='prod-eu').clearance.status==='needs_approval');assert.equal(approve(s,next).ok,true);s.tick(100);
 const blocked=s.run(next).legs.find(l=>l.id==='prod-na');assert.ok(['held','waiting'].includes(blocked.status));assert.match(blocked.blockedReason,/Another flight/);assert.equal(blocked.startedAt,null);
 assert.equal(s.command(failed,'rollback-leg',{legId:'prod-na'}).ok,true);s.tick(6);assert.equal(s.command(next,'refresh-evidence',{legId:'prod-na'}).ok,true);assert.equal(finish(s,next).status,'succeeded');
});

test('older regional checkpoints cannot overwrite a newer successful deployment',()=>{
 const s=fresh(),first=start(s);assert.equal(finish(s,first).status,'succeeded');const newer=start(s);assert.equal(finish(s,newer).status,'succeeded');
 const oldRecovery=s.command(first,'rollback-leg',{legId:'prod-eu'});assert.equal(oldRecovery.ok,false);assert.match(oldRecovery.reason,/newer operation/);assert.equal(s.run(newer).status,'succeeded');
});

test('parallel legs in the same flight cannot mutate the same target concurrently',()=>{
 const s=fresh();mutatePlan(s,p=>{const eu=p.legs.find(l=>l.id==='prod-eu'),na=p.legs.find(l=>l.id==='prod-na');eu.clearance.mode='auto';na.dependsOn=['staging'];na.target=eu.target;p.legs.find(l=>l.id==='publish').dependsOn=['prod-eu','prod-na'];});const id=start(s);let observedBlock=false;
 for(let i=0;i<350;i++){const r=s.run(id),regional=r.legs.filter(l=>['prod-eu','prod-na'].includes(l.id));assert.ok(regional.filter(l=>l.status==='running').length<=1);if(regional.some(l=>l.blockedReason))observedBlock=true;if(r.status==='succeeded')break;s.tick(1);}
 assert.equal(observedBlock,true);assert.equal(s.run(id).status,'succeeded');
});

test('registered systems receive independent editable plans with executable artifacts only',()=>{
 const Catalog=require('../dist/workspace-catalog.js');const storage=memory(),catalog=new Catalog(),s=new Store({catalog,storage,seed:false});
 const result=s.createPlan({systemId:'checkout',projectId:'commerce',name:'Checkout daily flight',owner:'Release steward'});assert.equal(result.ok,true,result.reason);assert.equal(s.runs({planId:result.planId}).length,0);
 const p=result.plan;assert.equal(p.sourcePackages[0].repository,'acme/commerce');assert.equal(p.sourcePackages[0].path,'systems/checkout');assert.deepEqual(p.legs.find(l=>l.kind==='build').components.map(c=>c.id),['web','api','consumer']);assert.equal(p.legs.find(l=>l.id==='prod-na').clearance.mode,'manual');
 assert.equal(s.createPlan({systemId:'missing',name:'No system'}).ok,false);assert.equal(s.createPlan({systemId:'checkout',projectId:'customer',name:'Bad project'}).ok,false);assert.equal(s.createPlan({systemId:'checkout',name:p.name}).ok,false);
 const restored=new Store({catalog,storage,seed:false});assert.equal(restored.plan(result.planId).systemId,'checkout');assert.equal(restored.createRun(result.planId).ok,true);
});

test('storage failure stays in memory and corrupted state does not restore',()=>{
 const denied={getItem(){throw Error('denied');},setItem(){throw Error('denied');}};const s=new Store({storage:denied,seed:false});assert.equal(start(s).startsWith('flight-'),true);assert.equal(s.storageAvailable,false);
 const broken=memory();broken.setItem(Store.STORAGE_KEY,'{');const clean=new Store({storage:broken,seed:false});assert.equal(clean.runs().length,0);assert.equal(clean.plans().length,3);
});
console.log('Flight plan semantics: '+passed+' tests passed.');
