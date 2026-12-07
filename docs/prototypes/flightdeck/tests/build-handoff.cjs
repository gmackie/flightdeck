'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const Catalog=require('../dist/workspace-catalog.js');
const Builds=require('../dist/build-store.js');
const Releases=require('../dist/release-store.js');
const Previews=require('../dist/preview-store.js');
const Delivery=require('../dist/delivery-store.js');
let passed=0;
function test(name,run){run();passed++;console.log('PASS '+name);}
function memory(){const data=new Map();return {getItem:key=>data.get(key)||null,setItem:(key,value)=>data.set(key,value)};}
function setup(storage=null){const catalog=new Catalog({storage}),builds=new Builds({catalog,storage});return {catalog,builds,releases:new Releases({catalog,builds,storage}),previews:new Previews({catalog,builds,storage}),manifest:builds.compose('build-4114',{environment:'staging'}).manifest};}
const clone=value=>JSON.parse(JSON.stringify(value));

test('handoffs reject missing authority and mismatched exact composition evidence',()=>{
  const {catalog,builds,manifest,releases,previews}=setup();
  assert.equal(new Releases({catalog}).createFromManifest(manifest).ok,false);
  assert.equal(new Previews({catalog}).createFromManifest(manifest).ok,false);
  for(const mutate of [m=>m.artifacts[0].digest+='0',m=>m.revision='a'.repeat(40),m=>m.root='systems/fulfillment']){
    const altered=clone(manifest);mutate(altered);
    assert.equal(releases.createFromManifest(altered,{builds}).ok,false);
    assert.equal(previews.createFromManifest(altered,{builds}).ok,false);
  }
  for(const mutate of [m=>m.verification.subjectDigest='wrong',m=>m.verification.id='invented-receipt']){
    const altered=clone(manifest);mutate(altered);
    assert.equal(releases.createFromManifest(altered,{builds}).ok,false);
    const preview=previews.createFromManifest(altered,{builds});
    assert.equal(preview.ok,true);
    assert.deepEqual(preview.environment.buildVerification,manifest.verification);
  }
  assert.equal(releases.createFromManifest(manifest,{environment:'unknown'}).ok,false);
});

test('release admission pins build outputs without borrowing an observation window',()=>{
  const {builds,manifest,releases}=setup();
  const result=releases.createFromManifest(manifest);
  assert.equal(result.ok,true);
  const r=result.release;
  assert.equal(r.snapshot.rollout.greenArtifact,manifest.digest);
  assert.equal(r.snapshot.rollout.admissionEvidence,manifest.verification.id);
  assert.equal(r.snapshot.rollout.desired,10);
  assert.equal(r.snapshot.rollout.observed,0);
  assert.equal(r.snapshot.rollout.window.requests,0);
  assert.equal(r.decision.canAdvance,false);
  assert.equal(r.snapshot.preview,null);
  assert.equal(releases.command(r.id,'advance').ok,false);
  assert.equal(releases.command(r.id,'preview-broken').ok,false);
  releases.tick(90);
  assert.equal(releases.get(r.id).decision.canAdvance,true);
  assert.equal(releases.command(r.id,'advance').ok,true);
  assert.equal(releases.get(r.id).snapshot.rollout.greenArtifact,manifest.digest);
  assert.deepEqual(releases.get(r.id).meta.artifactManifest.artifacts,manifest.artifacts);
  assert.equal(builds.get(manifest.buildId).status,'succeeded');
});

test('promotion reuses artifact bytes and duplicate admission is idempotent per environment',()=>{
  const {builds,manifest,releases}=setup();
  const before=builds.list().length,outputs=builds.artifacts().map(a=>a.digest).sort();
  const staging=releases.createFromManifest(manifest).release;
  assert.equal(releases.createFromManifest(manifest).reused,true);
  assert.equal(releases.catalog().length,9);
  const production=releases.createFromManifest(manifest,{environment:'production'}).release;
  assert.notEqual(staging.id,production.id);
  assert.equal(production.meta.environment,'production');
  assert.equal(production.snapshot.rollout.greenArtifact,staging.snapshot.rollout.greenArtifact);
  assert.deepEqual(production.meta.artifactManifest.artifacts,staging.meta.artifactManifest.artifacts);
  assert.equal(builds.list().length,before);
  assert.deepEqual(builds.artifacts().map(a=>a.digest).sort(),outputs);
});

test('preview provisioning reuses the exact build but independently verifies its data and generation',()=>{
  const {manifest,previews}=setup();
  const result=previews.createFromManifest(manifest),id=result.environment.id;
  assert.equal(result.ok,true);
  assert.equal(result.environment.artifact,manifest.digest);
  assert.equal(result.environment.buildVerification.status,'passed');
  assert.equal(result.environment.verification.status,'pending');
  assert.equal(result.environment.verification.runId,null);
  assert.equal(result.environment.dataset.validated,false);
  previews.tick(20);
  assert.equal(previews.get(id).verification.status,'running');
  previews.tick(48);
  const env=previews.get(id);
  assert.equal(env.verification.status,'passed');
  assert.equal(env.verification.artifact,manifest.digest);
  assert.equal(env.verification.datasetId,env.dataset.id);
  assert.notEqual(env.verification.runId,manifest.verification.id);
});

test('published outputs can materialize a preview before any Verify acceptance exists',()=>{
  const {builds,previews,releases}=setup();
  const id=builds.start({systemId:'checkout',ref:'review/preview-before-verification'}).build.id;
  builds.tick(180);
  const manifest=builds.composePreview(id).manifest;
  assert.equal(manifest.verification.status,'pending');
  assert.equal(releases.createFromManifest(manifest).ok,false);
  const result=previews.createFromManifest(manifest);
  assert.equal(result.ok,true);
  assert.equal(result.environment.verification.status,'pending');
  assert.equal(result.environment.buildVerification.status,'pending');
  previews.tick(68);
  assert.equal(previews.get(result.environment.id).verification.status,'passed');
  assert.equal(builds.get(id).verification.status,'pending');
});

test('a failed Verify candidate can be debugged in a preview without inventing passing evidence',()=>{
  const {builds,previews,releases}=setup();
  const build=builds.list().find(build=>build.verification.status==='failed');
  assert.ok(build);
  const manifest=builds.composePreview(build.id).manifest;
  assert.equal(manifest.verification.status,'failed');
  assert.equal(releases.createFromManifest(manifest).ok,false);
  const altered=clone(manifest);altered.verification.status='passed';altered.verification.checks.forEach(check=>check.status='passed');
  const result=previews.createFromManifest(altered);
  assert.equal(result.ok,true);
  assert.equal(result.environment.buildVerification.status,'failed');
  assert.equal(result.environment.verification.status,'pending');
  previews.tick(68);
  assert.equal(previews.get(result.environment.id).verification.status,'failed');
  assert.equal(previews.get(result.environment.id).artifact,manifest.digest);
});

test('partial output sets stay useful as artifacts but cannot become a full-system preview or release',()=>{
  const {builds,previews,releases}=setup();
  const id=builds.start({systemId:'checkout',ref:'review/partial-output',targetIds:['api']}).build.id;
  builds.tick(180);
  const manifest=builds.getCandidate(id);
  assert.equal(builds.publication(manifest).ok,true);
  assert.equal(manifest.completeSystem,false);
  assert.equal(builds.composePreview(id).ok,false);
  const result=previews.createFromManifest(manifest);
  assert.equal(result.ok,false);
  assert.match(result.reason,/Build all system targets/);
  builds.verify(id);builds.tick(24);
  assert.equal(builds.get(id).verification.status,'failed');
  assert.equal(releases.createFromManifest(builds.getCandidate(id)).ok,false);
});

test('forks reuse immutable outputs but require separate resources, data and evidence',()=>{
  const {manifest,previews}=setup();
  const id=previews.createFromManifest(manifest).environment.id;
  previews.tick(68);
  const parent=previews.get(id);
  const result=previews.command(id,'fork');
  assert.equal(result.ok,true);
  const fork=result.environment;
  assert.equal(fork.artifact,manifest.digest);
  assert.deepEqual(fork.artifactManifest,parent.artifactManifest);
  assert.equal(fork.verification.status,'pending');
  assert.notEqual(fork.dataset.id,parent.dataset.id);
  assert.ok(fork.resources.every(r=>!parent.resources.some(p=>p.id===r.id)));
  assert.equal(previews.get(id).verification.status,'passed');
});

test('rebuild and changed rehearsal candidate cannot retain false build attribution',()=>{
  const {manifest,previews}=setup();
  const a=previews.createFromManifest(manifest).environment.id;
  const b=previews.createFromManifest(manifest).environment.id;
  previews.tick(68);
  assert.equal(previews.command(a,'rebuild').ok,true);
  const rebuilt=previews.get(a);
  assert.notEqual(rebuilt.artifact,manifest.digest);
  assert.equal(rebuilt.artifactManifest,null);
  assert.equal(rebuilt.buildId,null);
  assert.equal(rebuilt.buildHistory[0].manifestDigest,manifest.digest);
  assert.equal(rebuilt.history[0].artifact,manifest.digest);
  assert.equal(previews.command(b,'verify',{candidate:'broken'}).ok,true);
  previews.tick(48);
  const broken=previews.get(b);
  assert.equal(broken.verification.status,'failed');
  assert.equal(broken.artifactManifest,null);
  assert.notEqual(broken.artifact,manifest.digest);
});

test('data refresh preserves build identity while invalidating only environment acceptance',()=>{
  const {manifest,previews}=setup();
  const id=previews.createFromManifest(manifest).environment.id;
  previews.tick(68);
  const prior=previews.get(id);
  assert.equal(previews.command(id,'refresh-data').ok,true);
  const next=previews.get(id);
  assert.equal(next.artifact,manifest.digest);
  assert.equal(next.buildId,manifest.buildId);
  assert.equal(next.artifactManifest.digest,manifest.digest);
  assert.deepEqual(next.artifactManifest.artifacts,manifest.artifacts);
  assert.notEqual(next.dataset.id,prior.dataset.id);
  assert.equal(next.verification.status,'invalidated');
  assert.equal(next.history[0].runId,prior.verification.runId);
});

test('persisted releases and previews resume pinned identities and simulation progress',()=>{
  const storage=memory(),first=setup(storage);
  const releaseId=first.releases.createFromManifest(first.manifest).release.id;
  const previewId=first.previews.createFromManifest(first.manifest).environment.id;
  first.releases.tick(30);first.releases.command(releaseId,'hold');first.previews.tick(24);
  const r=first.releases.get(releaseId),p=first.previews.get(previewId),again=setup(storage);
  assert.equal(again.releases.get(releaseId).snapshot.time,r.snapshot.time);
  assert.equal(again.releases.get(releaseId).snapshot.rollout.state,'paused');
  assert.deepEqual(again.releases.get(releaseId).meta.artifactManifest,r.meta.artifactManifest);
  assert.equal(again.previews.get(previewId).verification.runId,p.verification.runId);
  assert.equal(again.previews.get(previewId).artifact,p.artifact);
  again.previews.tick(44);
  assert.equal(again.previews.get(previewId).verification.status,'passed');
});

test('preview provenance survives reload without requiring build Verify acceptance',()=>{
  const storage=memory(),first=setup(storage);
  const buildId=first.builds.start({systemId:'checkout',ref:'review/persist-unverified-preview'}).build.id;
  first.builds.tick(180);
  const candidate=first.builds.composePreview(buildId).manifest;
  const previewId=first.previews.createFromManifest(candidate).environment.id;
  first.previews.tick(24);
  const second=setup(storage),restored=second.previews.get(previewId);
  assert.equal(restored.buildId,buildId);
  assert.equal(restored.artifact,candidate.digest);
  assert.equal(restored.buildVerification.status,'pending');
  assert.equal(restored.verification.status,'running');
  assert.equal(restored.buildHistory,undefined);
});

test('historical passed build receipts retain admitted releases while a new verification runs',()=>{
  const storage=memory(),first=setup(storage);
  const id=first.releases.createFromManifest(first.manifest).release.id;
  assert.equal(first.builds.verify(first.manifest.buildId,{rerun:true}).ok,true);
  assert.equal(first.builds.get(first.manifest.buildId).verification.status,'running');
  assert.equal(first.builds.admission(first.manifest).ok,true);
  const again=setup(storage);
  assert.equal(again.releases.get(id).meta.manifestDigest,first.manifest.digest);
});

test('build and artifact deep links restore selection with coherent workspace scope',()=>{
  const {catalog,builds,releases,previews,manifest}=setup();
  const ui={projectId:'all',systemId:'all',view:'systems',selected:'production',previewId:'checkout-pr-148',previewTab:'overview',previewFilter:'active',buildId:'build-4115',buildSection:'runs',buildTab:'overview',buildArtifactId:null,watched:new Set()};
  const location={hash:'#/builds/build-4114/artifacts?project=customer'},history={pushState(_,__,value){location.hash=value;},replaceState(_,__,value){location.hash=value;}};
  const sandbox={window:{},URLSearchParams,location,history};
  vm.runInNewContext(fs.readFileSync(require.resolve('../dist/workspace-ui.js'),'utf8'),sandbox);
  const workspace=sandbox.window.BranchlineWorkspaceUI({ui,catalog,builds,store:releases,previews});
  workspace.readRoute();
  assert.equal(ui.view,'builds');assert.equal(ui.buildId,'build-4114');assert.equal(ui.buildTab,'artifacts');assert.equal(ui.projectId,'commerce');assert.equal(ui.systemId,'checkout');
  workspace.route();assert.match(location.hash,/^#\/builds\/build-4114\/artifacts\?/);
  location.hash='#/builds/artifacts/'+encodeURIComponent(manifest.artifacts[0].digest);
  workspace.readRoute();assert.equal(ui.buildSection,'artifacts');assert.equal(ui.buildArtifactId,manifest.artifacts[0].digest);
  location.hash='#/builds/provider?system=identity';workspace.readRoute();
  assert.equal(ui.buildSection,'provider');assert.equal(ui.projectId,'customer');assert.equal(ui.systemId,'identity');
});

test('native delivery routes retain independent artifact selection beside the build registry',()=>{
  const {catalog,builds,releases,previews,manifest}=setup(),delivery=new Delivery({catalog});
  const ui={projectId:'all',systemId:'all',view:'delivery',selected:'production',previewId:'checkout-pr-148',previewTab:'overview',previewFilter:'active',buildId:'build-4115',buildSection:'runs',buildTab:'overview',buildArtifactId:manifest.artifacts[0].digest,artifactId:'hiring-platform-candidate',nativeSystem:'hiring-platform',artifactOpen:false,watched:new Set()};
  const location={hash:''},history={pushState(_,__,value){location.hash=value;},replaceState(_,__,value){location.hash=value;}};
  const sandbox={window:{},URLSearchParams,location,history};
  vm.runInNewContext(fs.readFileSync(require.resolve('../dist/workspace-ui.js'),'utf8'),sandbox);
  const workspace=sandbox.window.BranchlineWorkspaceUI({ui,catalog,delivery,builds,store:releases,previews});
  workspace.readRoute();assert.equal(ui.view,'dashboard');
  location.hash='#/delivery';workspace.readRoute();assert.equal(ui.view,'delivery');
  assert.equal(ui.artifactId,'hiring-platform-candidate');
  assert.equal(ui.buildArtifactId,manifest.artifacts[0].digest);
  location.hash='#/artifacts/hiring-platform-candidate';workspace.readRoute();
  assert.equal(ui.view,'artifacts');assert.equal(ui.artifactOpen,true);assert.equal(ui.artifactId,'hiring-platform-candidate');assert.equal(ui.systemId,'hiring-platform');
  workspace.route();assert.match(location.hash,/^#\/artifacts\/hiring-platform-candidate\?/);
  location.hash='#/state/hiring-platform';workspace.readRoute();
  assert.equal(ui.view,'state');assert.equal(ui.nativeSystem,'hiring-platform');
  workspace.route();assert.match(location.hash,/^#\/state\/hiring-platform\?/);
  location.hash='#/builds/artifacts/'+encodeURIComponent(manifest.artifacts[0].digest)+'?system=hiring-platform';workspace.readRoute();
  assert.equal(ui.view,'builds');assert.equal(ui.buildArtifactId,manifest.artifacts[0].digest);assert.equal(ui.systemId,'checkout');assert.equal(ui.artifactOpen,false);
  assert.equal(ui.artifactId.startsWith('checkout-'),true);
  assert.notEqual(ui.artifactId,ui.buildArtifactId);
});

console.log(`${passed} build handoff semantic checks passed.`);
