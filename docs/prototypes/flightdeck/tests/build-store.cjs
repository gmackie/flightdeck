'use strict';
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const Store = require('../dist/build-store.js');
const Catalog = require('../dist/workspace-catalog.js');
let passed=0;
function test(name,run){run();passed++;console.log('PASS '+name);}
const storage=()=>{const data=new Map();return {getItem:key=>data.get(key)||null,setItem:(key,value)=>data.set(key,value),data};};
const finish=(store,input)=>{const result=store.start(input);assert.equal(result.ok,true,result.reason);store.tick(result.build.duration);return store.get(result.build.id);};
const accept=(store,id)=>{const result=store.verify(id);assert.equal(result.ok,true,result.reason);store.tick(24);return store.compose(id);};

test('canonical synthetic descriptor hashes use real SHA-256',()=>{
  for(const input of ['', 'abc', 'branchline / café / 🚀', 'a'.repeat(150)]) assert.equal(Store.sha256(input),crypto.createHash('sha256').update(input).digest('hex'));
  assert.equal(Store.canonical({b:[2,1],a:{z:true,x:'x'}}),Store.canonical({a:{x:'x',z:true},b:[2,1]}));
});

test('fixtures cover six systems, failure states, cache reuse and immutable registry outputs',()=>{
  const s=new Store(),summary=s.summary();
  assert.equal(summary.total,15);assert.equal(summary.artifacts,28);
  assert.equal(new Set(s.list().map(b=>b.systemId)).size,6);
  assert.equal(s.get('build-4115').status,'running');
  assert.equal(s.get('build-4107').status,'failed');
  assert.equal(s.get('build-4108').verification.status,'failed');
  assert.equal(s.get('build-4109').status,'canceled');
  assert.equal(s.get('build-4111').cache.misses,0);
  assert.equal(s.compose('build-4114').ok,true);
  assert.ok(s.artifacts().every(a=>a.blobAvailable===false&&a.simulated&&a.digestScope==='canonical synthetic output descriptor'));
  assert.ok(s.artifacts().every(a=>!['database','queue','state','object-store'].includes(a.kind)));
});

test('monorepo target planning closes dependency DAG and excludes runtime resources',()=>{
  const s=new Store(),result=s.plan({systemId:'checkout',ref:'feature/targets',targetIds:['web']});
  assert.equal(result.ok,true);
  assert.deepEqual(result.plan.targets.map(t=>t.id),['api','web']);
  assert.deepEqual(result.plan.targets[1].dependsOn,['api']);
  assert.equal(result.plan.root,'systems/checkout');
  assert.equal(result.plan.repository,'acme/commerce');
  assert.equal(s.plan({systemId:'checkout',targetIds:['orders']}).ok,false);
  assert.equal(s.plan({systemId:'checkout',targetIds:[]}).ok,false);
  assert.equal(s.plan({systemId:'missing'}).ok,false);
  assert.equal(s.plan({systemId:'checkout',revision:'abc123'}).ok,false);
  assert.equal(s.plan({systemId:'checkout',ref:'main~1'}).ok,false);
});

test('cache keys isolate revision, root, target, recipe, toolchain, config and dependency lock',()=>{
  const s=new Store(),input={systemId:'checkout',ref:'main',revision:'a'.repeat(40)},base=s.plan(input).plan;
  for(const delta of [{revision:'b'.repeat(40)},{recipeVersion:'branchline-build/v2'},{toolchainPin:'node-24.0.0'},{configDigest:'sha256:'+'c'.repeat(64)},{lockfileDigest:'sha256:'+'d'.repeat(64)}]){
    const changed=s.plan({...input,...delta}).plan;
    assert.notEqual(changed.targets[0].cacheKey,base.targets[0].cacheKey);
    assert.notEqual(changed.targets[1].artifactDigest,base.targets[1].artifactDigest);
  }
  const other=s.plan({...input,systemId:'fulfillment'}).plan;
  assert.equal(base.repository,other.repository);assert.notEqual(base.root,other.root);
  assert.notEqual(base.targets[0].cacheKey,other.targets[0].cacheKey);
  assert.notEqual(base.targets[0].cacheKey,base.targets[1].cacheKey);
});

test('builds publish artifacts only after success and require a separate Verify receipt',()=>{
  const s=new Store(),count=s.artifacts().length,result=s.start({systemId:'identity',ref:'feat/new-source'});
  assert.equal(result.ok,true);assert.equal(result.build.status,'queued');
  assert.equal(s.verify(result.build.id).ok,false);assert.equal(s.compose(result.build.id).ok,false);
  s.tick(8);assert.equal(s.get(result.build.id).status,'running');assert.equal(s.artifacts().length,count);
  s.tick(result.build.duration);const built=s.get(result.build.id);
  assert.equal(built.status,'succeeded');assert.equal(built.progress,100);assert.equal(built.verification.status,'pending');
  assert.ok(s.artifacts().length>count);assert.equal(s.compose(built.id).ok,false);
  assert.equal(s.verify(built.id).ok,true);assert.equal(s.verify(built.id).ok,false);
  s.tick(12);assert.equal(s.get(built.id).verification.status,'running');assert.equal(s.compose(built.id).ok,false);
  s.tick(12);const composition=s.compose(built.id);assert.equal(composition.ok,true);
  assert.equal(composition.manifest.digest,composition.manifest.verification.subjectDigest);
  assert.deepEqual(composition.manifest.artifacts.map(a=>a.digest).sort(),composition.manifest.verification.artifactDigests);
});

test('identical inputs reuse artifacts without rebuilding or inheriting a different attempt receipt',()=>{
  const s=new Store(),old=s.get('build-4114'),priorArtifacts=s.artifacts().length,result=s.retry(old.id);
  assert.equal(result.ok,true);assert.notEqual(result.build.id,old.id);assert.equal(result.build.attempt,2);assert.equal(result.build.retryOf,old.id);
  assert.equal(result.build.cache.hits,old.targets.length);assert.equal(result.build.cache.misses,0);
  assert.deepEqual(s.get(old.id),old);
  s.tick(result.build.duration);const retry=s.get(result.build.id);
  assert.equal(retry.status,'succeeded');assert.deepEqual(retry.artifactDigests,old.artifactDigests);
  assert.equal(retry.manifestDigest,old.manifestDigest);assert.equal(retry.verification.status,'pending');
  // The unrelated seeded running build can finish during this tick; none of this
  // retry's artifacts is newly allocated.
  assert.ok(s.artifacts().length>=priorArtifacts);
  assert.ok(retry.artifactDigests.every(hash=>s.artifact(hash).buildIds.includes(old.id)&&s.artifact(hash).buildIds.includes(retry.id)));
  assert.equal(s.compose(retry.id).ok,false);
});

test('cancel preserves the attempt and a known compile failure remains reproducible on retry',()=>{
  const s=new Store(),running=s.get('build-4115');
  assert.equal(s.cancel(running.id).ok,true);
  const canceled=s.get(running.id);s.tick(100);
  assert.equal(s.get(running.id).status,'canceled');assert.equal(s.get(running.id).artifactDigests.length,0);
  assert.equal(s.compose(running.id).ok,false);assert.equal(s.cancel(running.id).ok,false);
  assert.equal(s.retry(running.id).ok,true);
  assert.equal(s.get(running.id).finishedAt,canceled.finishedAt);
  const failure=s.get('build-4107'),retry=s.retry(failure.id);
  assert.equal(retry.ok,true);assert.equal(retry.build.revision,failure.revision);
  s.tick(retry.build.duration);
  assert.equal(s.get(retry.build.id).status,'failed');assert.equal(s.verify(retry.build.id).ok,false);
  assert.equal(s.get(failure.id).finishedAt,failure.finishedAt);
});

test('a new revision produces new outputs and does not reuse an old acceptance',()=>{
  const s=new Store(),old=s.get('build-4114'),built=finish(s,{systemId:'checkout',ref:old.ref,revision:'9'.repeat(40)});
  assert.notEqual(built.manifestDigest,old.manifestDigest);
  assert.ok(built.artifactDigests.every(hash=>!old.artifactDigests.includes(hash)));
  const candidate=s.getCandidate(built.id);candidate.verification=old.verification;
  assert.equal(s.admission(candidate).ok,false);
});

test('Verify failure blocks admission while retaining the exact evaluated artifacts',()=>{
  const s=new Store(),built=finish(s,{systemId:'search',ref:'feature/ranking-fault',scenario:'verification-failure'});
  assert.equal(s.verify(built.id).ok,true);s.tick(24);
  const failed=s.get(built.id);
  assert.equal(failed.verification.status,'failed');assert.equal(failed.verification.checks.find(c=>c.id==='idempotency').status,'failed');
  assert.equal(s.compose(built.id).ok,false);
  assert.deepEqual(failed.verification.artifactDigests,built.artifactDigests.slice().sort());
  assert.equal(s.verify(built.id).ok,true);s.tick(24);
  assert.equal(s.get(built.id).verificationHistory.length,1);assert.equal(s.get(built.id).verification.status,'failed');
});

test('promotion changes environment metadata but preserves the admitted composition and artifacts',()=>{
  const s=new Store(),staging=s.compose('build-4114',{environment:'staging'}),production=s.compose('build-4114',{environment:'production'});
  assert.equal(staging.ok,true);assert.equal(production.ok,true);
  assert.equal(staging.manifest.digest,production.manifest.digest);
  assert.deepEqual(staging.manifest.artifacts,production.manifest.artifacts);
  assert.deepEqual(staging.manifest.verification,production.manifest.verification);
  assert.equal(s.admission(production.manifest).ok,true);
  assert.equal(s.compose('build-4114',{environment:'unsafe/target'}).ok,false);
});

test('full-system previews can use unverified or rejected published outputs without granting release acceptance',()=>{
  const s=new Store();
  for(const id of ['build-4110','build-4108']){
    const candidate=s.getCandidate(id),originalStatus=candidate.verification.status,result=s.composePreview(id);
    assert.equal(result.ok,true);assert.equal(result.manifest.environment,'preview');
    assert.equal(result.manifest.verification.status,originalStatus);
    assert.equal(s.publication(result.manifest).ok,true);assert.equal(s.admission(result.manifest).ok,false);assert.equal(s.compose(id).ok,false);
    const forged=structuredClone(result.manifest);forged.verification.status='passed';forged.verification.id='invented';
    const normalized=s.publication(forged);assert.equal(normalized.ok,true);
    assert.equal(normalized.manifest.verification.status,originalStatus);assert.notEqual(normalized.manifest.verification.id,'invented');
    const tampered=structuredClone(result.manifest);tampered.artifacts[0].digest='sha256:'+'0'.repeat(64);
    assert.equal(s.publication(tampered).ok,false);
  }
});

test('partial target outputs remain publishable while full-system Verify, preview and release are blocked',()=>{
  const s=new Store(),build=finish(s,{systemId:'checkout',ref:'feature/api-only',targetIds:['api']});
  assert.equal(build.status,'succeeded');assert.equal(build.artifactDigests.length,1);assert.equal(build.completeSystem,false);
  assert.deepEqual(build.missingTargets,['web','consumer']);
  const candidate=s.getCandidate(build.id);assert.equal(s.publication(candidate).ok,true);
  assert.equal(s.composePreview(build.id).ok,false);assert.match(s.composePreview(build.id).reason,/Missing outputs/);
  assert.equal(s.verify(build.id).ok,true);s.tick(24);
  const checked=s.get(build.id);
  assert.equal(checked.verification.status,'failed');assert.equal(checked.verification.checks.find(c=>c.id==='composition').status,'failed');
  assert.match(checked.verification.reason,/Storefront, Receipt consumer/);
  assert.equal(s.compose(build.id).ok,false);assert.match(s.admission(s.getCandidate(build.id)).reason,/every declared build target/);
  const forged=s.getCandidate(build.id);forged.completeSystem=true;forged.missingTargets=[];
  assert.equal(s.publication(forged).manifest.completeSystem,false);assert.equal(s.admission(forged).ok,false);
});

test('admission rejects forged fields, mismatched evidence and another attempt identity',()=>{
  const s=new Store(),original=s.compose('build-4114').manifest;
  const mutations=[m=>m.artifacts[0].digest='sha256:'+'0'.repeat(64),m=>m.digest='sha256:'+'a'.repeat(64),m=>m.systemId='identity',m=>m.revision='b'.repeat(40),m=>m.verification.subjectDigest='sha256:'+'c'.repeat(64),m=>m.verification.status='pending',m=>m.verification.id='forged',m=>m.repository='another/repository',m=>m.root='systems/fulfillment',m=>m.buildId='build-4101'];
  mutations.forEach(change=>{const manifest=structuredClone(original);change(manifest);assert.equal(s.admission(manifest).ok,false);});
  assert.equal(s.admission(original).ok,true);
});

test('a retained passing receipt remains valid while a new evaluation is pending',()=>{
  const s=new Store(),admitted=s.compose('build-4114').manifest;
  assert.equal(s.verify('build-4114',{rerun:true}).ok,true);
  assert.equal(s.compose('build-4114').ok,false);
  assert.equal(s.admission(admitted).ok,true);
  s.tick(24);const fresh=s.compose('build-4114').manifest;
  assert.notEqual(fresh.verification.id,admitted.verification.id);
  assert.equal(fresh.digest,admitted.digest);assert.equal(s.admission(admitted).ok,true);
});

test('reviewed plans are rederived and cannot inject targets, cache hits or output digests',()=>{
  const s=new Store(),review=s.plan({systemId:'identity',ref:'feature/plan'}).plan;
  const expected=review.targets[0].artifactDigest;
  review.targets[0].artifactDigest='sha256:'+'0'.repeat(64);review.targets[0].cacheHit=true;review.cacheHits=99;review.repo='wrong/repo';
  const result=s.start({plan:review});assert.equal(result.ok,true);
  assert.equal(result.build.targets[0].artifactDigest,expected);assert.equal(result.build.cache.hits,0);
  assert.equal(result.build.repository,'acme/customer-platform');
});

test('large clock advances retain lifecycle order and never pass Verify automatically',()=>{
  const s=new Store(),result=s.start({systemId:'notifications',ref:'feature/large-clock'});
  s.tick(604800);const build=s.get(result.build.id);
  assert.equal(build.status,'succeeded');assert.equal(build.finishedAt,build.createdAt+build.duration);
  assert.equal(build.verification.status,'pending');
  assert.ok(build.logs.every((event,i,events)=>i===0||event.at>=events[i-1].at));
  assert.ok(build.steps.every(step=>step.status==='succeeded'));
  assert.throws(()=>s.tick(-1));assert.throws(()=>s.tick(Infinity));
});

test('snapshots are defensive copies and scope filters isolate project systems',()=>{
  const s=new Store(),build=s.get('build-4114'),hash=build.artifactDigests[0],artifact=s.artifact(hash);
  build.targets[0].name='mutated';build.verification.status='failed';artifact.provenance.source.revision='changed';
  assert.notEqual(s.get(build.id).targets[0].name,'mutated');assert.equal(s.compose(build.id).ok,true);
  assert.notEqual(s.artifact(hash).provenance.source.revision,'changed');
  assert.ok(s.list({projectId:'customer'}).every(b=>['identity','notifications'].includes(b.systemId)));
  assert.ok(s.artifacts({systemId:'checkout'}).every(a=>a.systemId==='checkout'));
  assert.equal(s.list({systemId:'missing'}).length,0);
  assert.equal(s.list({search:'feat/receipt-deduplication'}).length,1);
});

test('browser persistence restores active builds, immutable manifests and receipt history',()=>{
  const memory=storage(),s=new Store({storage:memory}),manifest=s.compose('build-4114').manifest;
  s.verify('build-4114',{rerun:true});s.tick(8);
  const active=s.get('build-4115'),restored=new Store({storage:memory});
  assert.deepEqual(restored.get(active.id),active);
  assert.equal(restored.get('build-4114').verification.status,'running');
  assert.equal(restored.admission(manifest).ok,true);
  restored.tick(16);assert.equal(restored.get('build-4114').verification.status,'passed');
  assert.equal(restored.admission(manifest).ok,true);
});

test('unavailable or malformed local storage falls back without losing an operable demo',()=>{
  const unavailable=new Store({storage:{getItem(){throw Error('blocked');},setItem(){throw Error('blocked');}}});
  assert.equal(unavailable.get('build-4114').persistence,'memory_only');assert.equal(unavailable.compose('build-4114').ok,true);
  const memory=storage(),s=new Store({storage:memory}),saved=JSON.parse(memory.getItem(Store.STORAGE_KEY));
  saved.artifacts[0].digest='sha256:'+'0'.repeat(64);memory.setItem(Store.STORAGE_KEY,JSON.stringify(saved));
  const restored=new Store({storage:memory});assert.equal(restored.summary().total,15);assert.equal(restored.compose('build-4114').ok,true);
});

test('restore rejects cleared compile-failure schedules and incomplete published output sets',()=>{
  const memory=storage(),s=new Store({storage:memory}),started=s.start({systemId:'checkout',ref:'feature/persisted-failure',scenario:'compile-failure'});
  const saved=JSON.parse(memory.getItem(Store.STORAGE_KEY));
  saved.builds.find(build=>build.id===started.build.id)._failureAt=null;
  memory.setItem(Store.STORAGE_KEY,JSON.stringify(saved));
  const restored=new Store({storage:memory});restored.tick(200);
  assert.equal(restored.get(started.build.id),null);
  assert.ok(restored.artifacts().every(artifact=>artifact.revision!==started.build.revision));
  const incomplete=JSON.parse(memory.getItem(Store.STORAGE_KEY));
  incomplete.builds.find(build=>build.id==='build-4114').artifactDigests.pop();
  memory.setItem(Store.STORAGE_KEY,JSON.stringify(incomplete));
  const repaired=new Store({storage:memory}),build=repaired.get('build-4114');
  assert.deepEqual(build.artifactDigests.slice().sort(),build.targets.map(target=>target.artifactDigest).sort());
  assert.equal(repaired.compose(build.id).ok,true);
});

test('provider projections distinguish Flightdeck artifacts from Verify authority and expose no connected mutation endpoint',()=>{
  const s=new Store(),snapshot=s.providerSnapshot({systemId:'checkout'});
  assert.equal(snapshot.mode,'full_snapshot');assert.equal(snapshot.delivery.connected,false);assert.equal(snapshot.delivery.commandsEndpoint,null);
  assert.ok(snapshot.entities.filter(e=>e.kind==='Build').every(e=>e.authority==='Flightdeck'&&e.spec.systemRef==='service:atlas/checkout'));
  assert.ok(snapshot.entities.filter(e=>e.kind==='VerificationEvidence').every(e=>e.authority==='Verify'));
  assert.ok(snapshot.entities.every(e=>e.entityRef&&Array.isArray(e.relations)));
  assert.ok(snapshot.relations.some(r=>r.type==='produces'));
  assert.deepEqual(s.toolResult('build_get',{id:'build-4114'}),s.get('build-4114'));
  assert.equal(s.toolResult('build_plan',{systemId:'identity'}).ok,true);
  assert.equal(s.toolResult('atlas_provider_snapshot').provider,'branchline');
});

test('locally registered systems can build without inventing artifacts for their synthetic database',()=>{
  const catalog=new Catalog(),result=catalog.addSystem({projectId:'commerce',name:'New system',repo:'acme/commerce',root:'systems/new',adapters:['Wrangler']}),s=new Store({catalog});
  assert.equal(result.ok,true);assert.deepEqual(s.targets(result.system.id).map(t=>t.id),['application']);
  const built=finish(s,{systemId:result.system.id,ref:'main'});assert.equal(built.status,'succeeded');
  assert.equal(accept(s,built.id).ok,true);
});

test('the added hiring catalog system builds eight Worker targets without shifting existing fixture identities',()=>{
  const catalog=new Catalog(),s=new Store({catalog}),hiring=catalog.system('hiring-platform');
  assert.ok(hiring);
  assert.equal(s.get('build-4114').systemId,'checkout');assert.equal(s.get('build-4114').verification.status,'passed');
  assert.equal(s.get('build-4115').systemId,'checkout');assert.equal(s.get('build-4115').status,'running');
  const targets=s.targets(hiring.id),runtimeIds=['domain-state','read-model','documents','events'];
  assert.equal(targets.length,8);assert.ok(targets.every(target=>target.kind==='worker-bundle'));
  assert.ok(targets.every(target=>!runtimeIds.includes(target.id)));
  const built=finish(s,{systemId:hiring.id,ref:'feature/native-build',scenario:'healthy'});
  assert.equal(built.status,'succeeded');assert.equal(built.artifactDigests.length,8);assert.equal(built.completeSystem,true);
  assert.equal(s.composePreview(built.id).ok,true);assert.equal(s.compose(built.id).ok,false);
  const accepted=accept(s,built.id);assert.equal(accepted.ok,true);
  assert.equal(accepted.manifest.repository,hiring.repo);assert.equal(accepted.manifest.root,hiring.root);
  assert.ok(accepted.manifest.artifacts.every(artifact=>artifact.kind==='worker-bundle'&&!runtimeIds.includes(artifact.targetId)));
});

console.log(`${passed} build-store semantic checks passed.`);
