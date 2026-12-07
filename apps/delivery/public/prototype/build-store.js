(function (root, factory) {
  'use strict';
  const Catalog = typeof module === 'object' && module.exports ? require('./workspace-catalog.js') : root.BranchlineWorkspaceCatalog;
  const Store = factory(Catalog);
  root.BranchlineBuildStore = Store;
  if (typeof module === 'object' && module.exports) module.exports = Store;
})(typeof window === 'undefined' ? globalThis : window, function (Catalog) {
  'use strict';
  const STORAGE_KEY = 'branchline-builds-v1';
  const SCHEMA = 1;
  const START = Date.UTC(2026, 11, 6, 15, 0, 0) / 1000;
  const clone = value => value == null ? value : JSON.parse(JSON.stringify(value));
  const canonical = value => Array.isArray(value) ? '[' + value.map(canonical).join(',') + ']' : value && typeof value === 'object' ? '{' + Object.keys(value).sort().filter(k => value[k] !== undefined).map(k => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}' : JSON.stringify(value);
  const clean = value => typeof value === 'string' ? value.trim() : '';
  const inScope = (value, filters) => (!filters.projectId || filters.projectId === 'all' || value.projectId === filters.projectId) && (!filters.systemId || filters.systemId === 'all' || value.systemId === filters.systemId);
  const finite = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;
  const terminal = ['succeeded','failed','canceled'];
  const stateNames = ['queued','running',...terminal];
  const scenarioAliases = {healthy:'healthy',success:'healthy','compile-failure':'compile-failure','build-failure':'compile-failure','verification-failure':'verification-failure'};
  const stageNames = [['source','Resolve source'],['plan','Plan targets'],['build','Build targets'],['package','Package outputs'],['publish','Publish artifacts']];

  // SHA-256 hashes the canonical synthetic build inputs, not executable bytes. This
  // browser demo publishes metadata only; a production registry hashes actual blobs.
  function sha256(value) {
    const bytes = new TextEncoder().encode(value), length = bytes.length;
    const words = new Uint32Array(Math.ceil((length + 9) / 64) * 16);
    bytes.forEach((byte,i) => { words[i >>> 2] |= byte << (24 - (i % 4) * 8); });
    words[length >>> 2] |= 0x80 << (24 - (length % 4) * 8);
    words[words.length - 2] = Math.floor(length / 0x20000000);
    words[words.length - 1] = (length * 8) >>> 0;
    const hash = new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]);
    const constants = [0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
    const rotate = (n,bits) => (n >>> bits) | (n << (32-bits)), schedule = new Uint32Array(64);
    for (let offset=0; offset<words.length; offset+=16) {
      schedule.set(words.subarray(offset,offset+16));
      for (let i=16;i<64;i++) { const a=schedule[i-15],b=schedule[i-2]; schedule[i]=(schedule[i-16]+(rotate(a,7)^rotate(a,18)^(a>>>3))+schedule[i-7]+(rotate(b,17)^rotate(b,19)^(b>>>10)))>>>0; }
      let [a,b,c,d,e,f,g,h]=hash;
      for (let i=0;i<64;i++) { const t1=(h+(rotate(e,6)^rotate(e,11)^rotate(e,25))+((e&f)^(~e&g))+constants[i]+schedule[i])>>>0, t2=((rotate(a,2)^rotate(a,13)^rotate(a,22))+((a&b)^(a&c)^(b&c)))>>>0; h=g;g=f;f=e;e=(d+t1)>>>0;d=c;c=b;b=a;a=(t1+t2)>>>0; }
      [a,b,c,d,e,f,g,h].forEach((v,i)=>{hash[i]=(hash[i]+v)>>>0;});
    }
    return [...hash].map(n=>n.toString(16).padStart(8,'0')).join('');
  }
  const digest = value => 'sha256:' + sha256(canonical(value));
  const revisionFor = (system,ref,scenario) => sha256(system.repo + ':' + system.root + ':' + ref + ':' + scenario).slice(0,40);
  const artifactKind = component => /Workers|Durable Objects/.test(component.provider) ? 'worker-bundle' : component.kind === 'frontend' ? 'static-bundle' : /Lambda/.test(component.provider) ? 'function-bundle' : /Kubernetes/.test(component.provider) ? 'oci-image' : 'worker-bundle';
  const kindSize = {'worker-bundle':168000,'static-bundle':2800000,'oci-image':48000000,'function-bundle':780000};
  const kindRecipe = {'worker-bundle':'wrangler-bundle/v3','static-bundle':'vite-assets/v4','oci-image':'container-build/v2','function-bundle':'lambda-package/v2'};

  class BranchlineBuildStore {
    constructor(options={}) {
      this.catalog = options.catalog || new Catalog();
      this.storage = options.storage || null;
      this.storageAvailable = Boolean(this.storage);
      this.time = START;
      this.sequence = 4100;
      this.eventSequence = 0;
      this.providerRevision = 1;
      this.entries = new Map();
      this.registry = new Map();
      this.cache = new Map();
      if (!this.restore()) this.seed();
    }

    targets(systemId) {
      const system = this.catalog.system(systemId);
      if (!system) return [];
      const components = system.components.filter(c => ['frontend','service','worker'].includes(c.kind));
      const targets = components.map(c=>{
        const kind=artifactKind(c);
        return {id:c.id,name:c.name,kind,path:system.root+'/'+c.id,dependsOn:[],recipe:kindRecipe[kind],toolchain:kind==='oci-image'?'node-22.12.0 / buildkit-0.17.3':'node-22.12.0 / pnpm-9.14.4',platform:({'oci-image':'linux/amd64','worker-bundle':'cloudflare/worker','static-bundle':'web/browser','function-bundle':'lambda/nodejs22.x'})[kind],componentId:c.id};
      });
      // Shared generated contracts are compiled into the dependent output. Runtime
      // dependency edges to databases, queues and buckets do not become build jobs.
      const api=targets.find(t=>t.id==='api'||t.id==='gateway'||t.id==='ingress');
      for (const target of targets) if (api && target.id!==api.id && ['web','consumer','worker','aggregate'].includes(target.id)) target.dependsOn=[api.id];
      return clone(targets);
    }

    normalizeInput(input={}) {
      const system=this.catalog.system(input.systemId);
      if (!system) return {ok:false,reason:'Choose an existing system to build.'};
      const ref=clean(input.ref)||'main';
      if (ref.length>160 || /[\s\u0000-\u001f\u007f~^:?*\[\\]/.test(ref) || ref.includes('..') || ref.startsWith('-')) return {ok:false,reason:'Use a branch or tag name without spaces or Git revision operators.'};
      const scenario=scenarioAliases[input.scenario||'healthy'];
      if (!scenario) return {ok:false,reason:'Choose a healthy, build-failure, or verification-failure demo scenario.'};
      const revision=clean(input.revision)||revisionFor(system,ref,scenario);
      if (!/^[a-f0-9]{40}$/i.test(revision)) return {ok:false,reason:'Use an immutable 40-character source commit SHA, or leave it blank for the demo resolver.'};
      const all=this.targets(system.id), wanted=input.targetIds==null ? all.map(t=>t.id) : input.targetIds;
      if (!Array.isArray(wanted)||!wanted.length||wanted.some(id=>typeof id!=='string'||!all.some(t=>t.id===id))) return {ok:false,reason:'Select at least one build target from this system.'};
      const targetIds=[];
      const visit=id=>{if(targetIds.includes(id))return;const target=all.find(t=>t.id===id);target.dependsOn.forEach(visit);targetIds.push(id);};
      [...new Set(wanted)].sort().forEach(visit);
      const recipeVersion=clean(input.recipeVersion)||'branchline-build/v1', toolchainPin=clean(input.toolchainPin)||'default';
      if(recipeVersion.length>100||toolchainPin.length>100) return {ok:false,reason:'Keep recipe and toolchain pins within 100 characters.'};
      const configDigest=clean(input.configDigest)||digest({systemId:system.id,profile:'portable-runtime-config/v1',schema:system.schema});
      const lockfileDigest=clean(input.lockfileDigest)||digest({repository:system.repo,lockfile:'pnpm-lock.yaml',version:4});
      if(!/^sha256:[a-f0-9]{64}$/.test(configDigest)||!/^sha256:[a-f0-9]{64}$/.test(lockfileDigest))return {ok:false,reason:'Configuration and dependency-lock digests must be SHA-256 values.'};
      return {ok:true,input:{systemId:system.id,ref,revision:revision.toLowerCase(),targetIds,scenario,recipeVersion,toolchainPin,configDigest,lockfileDigest}};
    }

    plan(input={}) {
      const normalized=this.normalizeInput(input);
      if(!normalized.ok)return normalized;
      const data=normalized.input,system=this.catalog.system(data.systemId),all=this.targets(data.systemId),computed=[];
      for(const id of data.targetIds){
        const target=all.find(t=>t.id===id), dependencies=target.dependsOn.map(dep=>({targetId:dep,digest:computed.find(t=>t.id===dep).artifactDigest}));
        const inputs={schema:1,systemId:system.id,repository:system.repo,root:system.root,revision:data.revision,targetId:id,path:target.path,kind:target.kind,recipe:target.recipe,recipeVersion:data.recipeVersion,toolchain:data.toolchainPin==='default'?target.toolchain:data.toolchainPin,platform:target.platform,configDigest:data.configDigest,lockfileDigest:data.lockfileDigest,dependencies};
        const cacheKey=digest(inputs),artifactDigest=digest({type:'branchline-synthetic-output',inputs});
        const cacheHit=data.scenario!=='compile-failure'&&this.cache.get(cacheKey)===artifactDigest&&this.registry.has(artifactDigest);
        computed.push({...target,toolchain:inputs.toolchain,inputs,cacheKey,artifactDigest,digest:artifactDigest,cacheHit,duration:cacheHit?1:target.kind==='oci-image'?12:9});
      }
      const cacheHits=computed.filter(t=>t.cacheHit).length,buildSeconds=computed.reduce((sum,t)=>sum+t.duration,0),estimatedSeconds=3+4+3+buildSeconds+5+3;
      return {ok:true,plan:{...data,projectId:system.projectId,systemName:system.name,repo:system.repo,repository:system.repo,root:system.root,owner:system.owner,targets:computed,estimatedSeconds,cacheHits,cacheMisses:computed.length-cacheHits,buildSeconds,sourceProvider:system.projectId==='customer'?'gitlab':'github',resolved:true,simulated:true}};
    }

    start(input={}) {
      // A reviewed plan is a convenience, not authority: derive target inputs and
      // cache eligibility again, ignoring all caller-supplied derived fields.
      const planned=this.plan(input.plan||input);
      if(!planned.ok)return planned;
      if(this.entries.size>=300)return {ok:false,reason:'This browser demo supports 300 retained build attempts.'};
      const plan=planned.plan,system=this.catalog.system(plan.systemId),id='build-'+(++this.sequence),queuedAt=this.time;
      const steps=stageNames.map(([id,name],i)=>({id,name,status:'pending',elapsed:0,duration:[4,3,plan.buildSeconds,5,3][i]}));
      let cursor=queuedAt+3;
      steps.forEach(step=>{step.startedAt=cursor;step.finishedAt=cursor+step.duration;cursor=step.finishedAt;});
      const build={id,projectId:system.projectId,systemId:system.id,systemName:system.name,repository:system.repo,repo:system.repo,root:system.root,ref:plan.ref,revision:plan.revision,title:clean(input.title)||`${system.name} · ${plan.ref}`,owner:system.owner,ownerInitials:system.ownerInitials,status:'queued',attempt:1,retryOf:null,createdAt:queuedAt,startedAt:queuedAt+3,finishedAt:null,duration:plan.estimatedSeconds,elapsed:0,progress:0,targets:plan.targets.map(t=>({...clone(t),status:'pending',elapsed:0})),steps,logs:[],artifactDigests:[],verification:{status:'pending',checks:[],policyVersion:system.policy,authority:'Verify',simulated:true},verificationHistory:[],cache:{hits:plan.cacheHits,misses:plan.cacheMisses},manifestDigest:null,sourceProvider:plan.sourceProvider,scenario:plan.scenario,simulated:true,_input:this.normalizeInput(plan).input,_published:false,_failureAt:null};
      if(plan.scenario==='compile-failure')build._failureAt=steps[2].startedAt+Math.max(3,Math.floor(plan.buildSeconds*.55));
      this.entries.set(id,build);
      this.log(build,queuedAt,'info','queue',`Queued immutable revision ${plan.revision.slice(0,12)} for ${plan.targets.length} build targets.`);
      this.providerRevision++;this.save();
      return {ok:true,build:this.get(id)};
    }

    log(build,at,level,stage,message,targetId) {
      build.logs.push({id:'build-event-'+(++this.eventSequence),at,level,stage,message,...(targetId?{targetId}:{})});
      build.logs.sort((a,b)=>a.at-b.at||a.id.localeCompare(b.id));
    }

    updateBuild(build) {
      if(terminal.includes(build.status))return;
      const elapsed=Math.max(0,this.time-build.createdAt),failure=build._failureAt!=null&&this.time>=build._failureAt,end=failure?build._failureAt:Math.min(this.time,build.createdAt+build.duration);
      build.elapsed=Math.min(elapsed,failure?build._failureAt-build.createdAt:build.duration);
      build.progress=Math.min(100,Math.floor(build.elapsed/build.duration*100));
      build.status=this.time<build.startedAt?'queued':'running';
      for(const step of build.steps){
        const previous=step.status;
        step.elapsed=Math.max(0,Math.min(step.duration,end-step.startedAt));
        step.status=end>=step.finishedAt?'succeeded':end>=step.startedAt?'running':'pending';
        if(failure&&step.id==='build')step.status='failed';
        if(step.status!==previous){
          if(previous==='pending'&&end>=step.startedAt)this.log(build,step.startedAt,'info',step.id,step.name+' started.');
          if(step.status==='succeeded')this.log(build,step.finishedAt,'success',step.id,step.id==='source'?`Resolved ${build.repository}@${build.revision}; source root ${build.root}.`:step.id==='plan'?`${build.cache.hits} cache hits · ${build.cache.misses} targets require execution.`:step.id==='publish'?'Immutable artifact metadata published to the demo registry.':step.name+' completed.');
        }
      }
      let targetStart=build.steps[2].startedAt;
      for(const target of build.targets){
        const previous=target.status,targetEnd=targetStart+target.duration;
        target.elapsed=Math.max(0,Math.min(target.duration,end-targetStart));
        target.status=end>=targetEnd?(target.cacheHit?'cached':'succeeded'):end>=targetStart?'running':'pending';
        if(failure&&end>=targetStart&&end<targetEnd)target.status='failed';
        if(target.status!==previous&&target.status!=='pending')this.log(build,target.status==='running'?targetStart:Math.min(targetEnd,end),target.status==='failed'?'error':['cached','succeeded'].includes(target.status)?'success':'info','build',target.status==='cached'?`${target.name}: reused verified cache key ${target.cacheKey.slice(7,19)}.`:target.status==='failed'?`${target.name}: typecheck rejected an incompatible generated contract.`:target.status==='succeeded'?`${target.name}: ${target.kind} output assembled.`:`${target.name}: executing ${target.recipe}.`,target.id);
        targetStart=targetEnd;
      }
      if(failure){
        build.status='failed';build.finishedAt=build._failureAt;
        this.log(build,build._failureAt,'error','build','Build failed. No release composition or Verify acceptance was created. Retry preserves this attempt and the same source inputs.');
        this.providerRevision++;
      }else if(this.time>=build.createdAt+build.duration){
        build.status='succeeded';build.finishedAt=build.createdAt+build.duration;build.progress=100;
        this.publish(build);
        build.manifestDigest=this.candidateDigest(build);
        this.providerRevision++;
      }
    }

    publish(build) {
      if(build._published)return;
      for(const target of build.targets){
        let artifact=this.registry.get(target.artifactDigest);
        if(!artifact){
          artifact={id:'artifact-'+target.artifactDigest.slice(7,23),digest:target.artifactDigest,name:target.name,targetId:target.id,kind:target.kind,systemId:build.systemId,projectId:build.projectId,systemName:build.systemName,repository:build.repository,root:build.root,revision:build.revision,ref:build.ref,sizeBytes:kindSize[target.kind]+parseInt(target.artifactDigest.slice(-5),16),createdAt:build.finishedAt,buildId:build.id,buildIds:[build.id],recipe:target.recipe,toolchain:target.toolchain,configDigest:target.inputs.configDigest,lockfileDigest:target.inputs.lockfileDigest,provenance:{source:{repository:build.repository,root:build.root,revision:build.revision},recipe:target.recipe,recipeVersion:target.inputs.recipeVersion,toolchain:target.toolchain,platform:target.platform,configDigest:target.inputs.configDigest,lockfileDigest:target.inputs.lockfileDigest,dependencies:clone(target.inputs.dependencies),cacheKey:target.cacheKey,inputs:clone(target.inputs)},simulated:true,digestScope:'canonical synthetic output descriptor',blobAvailable:false};
          this.registry.set(artifact.digest,artifact);
        }else if(!artifact.buildIds.includes(build.id))artifact.buildIds.push(build.id);
        this.cache.set(target.cacheKey,target.artifactDigest);
      }
      build.artifactDigests=build.targets.map(t=>t.artifactDigest);
      build._published=true;
    }

    tick(seconds=1) {
      if(!Number.isFinite(seconds)||seconds<0||seconds>604800)throw new Error('tick requires finite seconds between zero and seven days.');
      this.time+=seconds;
      for(const build of this.entries.values()){
        this.updateBuild(build);
        const receipt=build.verification;
        if(receipt.status==='running'){
          receipt.elapsed=Math.min(receipt.duration,Math.max(0,this.time-receipt.startedAt));
          receipt.progress=Math.min(100,Math.floor(receipt.elapsed/receipt.duration*100));
          receipt.checks.forEach((check,i)=>{const end=receipt.startedAt+(i+1)*receipt.duration/receipt.checks.length,start=end-receipt.duration/receipt.checks.length;check.status=this.time>=end?((build.scenario==='verification-failure'&&i===2)||(i===3&&!this.coverage(build).completeSystem)?'failed':'passed'):this.time>=start?'running':'pending';});
          if(this.time>=receipt.startedAt+receipt.duration){
            receipt.status=receipt.checks.some(c=>c.status==='failed')?'failed':'passed';receipt.finishedAt=receipt.startedAt+receipt.duration;
            receipt.reason=receipt.status==='passed'?'All required demo assertions passed for this exact artifact composition.':!this.coverage(build).completeSystem?'The system composition is incomplete. Missing outputs: '+this.coverage(build).missingTargetNames.join(', ')+'.':'The idempotency assertion failed for this exact artifact composition.';
            this.log(build,receipt.finishedAt,receipt.status==='passed'?'success':'error','verify',receipt.reason);
            this.providerRevision++;
          }
        }
      }
      this.save();return this.list();
    }

    cancel(id) {
      const build=this.entries.get(id);
      if(!build)return {ok:false,reason:'Build not found.'};
      if(!['queued','running'].includes(build.status))return {ok:false,reason:'Only a queued or running build can be canceled.'};
      this.updateBuild(build);
      if(terminal.includes(build.status))return {ok:false,reason:'This build has already finished.'};
      build.status='canceled';build.finishedAt=this.time;
      build.steps.forEach(s=>{if(s.status==='running'||s.status==='pending')s.status='canceled';});
      build.targets.forEach(t=>{if(t.status==='running'||t.status==='pending')t.status='canceled';});
      this.log(build,this.time,'info','queue','Build canceled. This attempt and its logs remain in history.');
      this.providerRevision++;this.save();return {ok:true,build:this.get(id)};
    }

    retry(id) {
      const previous=this.entries.get(id);
      if(!previous)return {ok:false,reason:'Build not found.'};
      if(!terminal.includes(previous.status))return {ok:false,reason:'Finish or cancel this attempt before retrying.'};
      const result=this.start({...clone(previous._input),title:previous.title});
      if(!result.ok)return result;
      const build=this.entries.get(result.build.id);
      build.attempt=previous.attempt+1;build.retryOf=previous.id;
      this.log(build,this.time,'info','queue',`Attempt ${build.attempt} retains ${previous.id} and resolves the same immutable source revision.`);
      this.save();return {ok:true,build:this.get(build.id)};
    }

    artifactSummary(target) {
      return {targetId:target.id,name:target.name,kind:target.kind,digest:target.artifactDigest,recipe:target.recipe,toolchain:target.toolchain};
    }

    candidateContent(build) {
      return {schema:'branchline-composition/v1',systemId:build.systemId,projectId:build.projectId,repository:build.repository,root:build.root,revision:build.revision,artifacts:build.targets.map(t=>this.artifactSummary(t)).sort((a,b)=>a.targetId.localeCompare(b.targetId))};
    }

    candidateDigest(build) { return digest(this.candidateContent(build)); }

    coverage(build) {
      const expected=this.targets(build.systemId),present=new Set(build.targets.map(t=>t.id)),missing=expected.filter(t=>!present.has(t.id));
      return {completeSystem:missing.length===0,missingTargets:missing.map(t=>t.id),missingTargetNames:missing.map(t=>t.name)};
    }

    getCandidate(id) {
      const build=this.entries.get(id);
      if(!build||build.status!=='succeeded'||!build._published)return null;
      const hash=this.candidateDigest(build);
      return {...this.candidateContent(build),id:'composition-'+hash.slice(7,23),digest:hash,buildId:build.id,ref:build.ref,verification:clone(build.verification),...this.coverage(build),simulated:true,createdAt:build.finishedAt};
    }

    verify(id,options={}) {
      const build=this.entries.get(id);
      if(!build)return {ok:false,reason:'Build not found.'};
      if(build.status!=='succeeded')return {ok:false,reason:'Verify requires a successful, published artifact composition.'};
      if(build.verification.status==='running')return {ok:false,reason:'Verify is already evaluating this exact composition.'};
      if(build.verification.status==='passed'&&build.verification.subjectDigest===this.candidateDigest(build)&&!options.rerun)return {ok:false,reason:'This exact composition already has current passing evidence.'};
      if(build.verification.id)build.verificationHistory.push(clone(build.verification));
      const system=this.catalog.system(build.systemId);
      build.verification={id:'verify-'+build.id+'-'+(build.verificationHistory.length+1),status:'running',subjectDigest:this.candidateDigest(build),artifactDigests:build.artifactDigests.slice().sort(),policyVersion:system.policy,authority:'Verify',issuer:'verify-demo-adapter',startedAt:this.time,finishedAt:null,duration:24,elapsed:0,progress:0,simulated:true,checks:[{id:'provenance',name:'Source and artifact provenance',status:'pending'},{id:'contracts',name:'Consumer and API compatibility',status:'pending'},{id:'idempotency',name:'Retry and idempotency invariants',status:'pending'},{id:'composition',name:'Complete system composition',status:'pending',reason:this.coverage(build).completeSystem?'All declared system targets are present.':'Missing outputs: '+this.coverage(build).missingTargetNames.join(', ')+'. No retained baseline is selected.'}]};
      this.log(build,this.time,'info','verify','Requested Verify acceptance for pinned composition '+build.verification.subjectDigest.slice(7,19)+'.');
      this.providerRevision++;this.save();return {ok:true,build:this.get(id)};
    }

    compose(id,{environment='staging'}={}) {
      const manifest=this.getCandidate(id);
      if(!manifest)return {ok:false,reason:'Only successful builds with published outputs can form a release.'};
      if(manifest.verification.status!=='passed')return {ok:false,reason:manifest.verification.status==='failed'?'Verify rejected this composition. Fix the source and build a new candidate.':manifest.verification.status==='running'?'Verify is still evaluating this composition.':'Request Verify acceptance before using this composition.'};
      const env=clean(environment);
      if(!/^[a-z][a-z0-9-]{0,39}$/.test(env))return {ok:false,reason:'Use a named environment such as preview, staging, beta, or production.'};
      manifest.environment=env;
      const accepted=this.admission(manifest);
      return accepted.ok?{ok:true,manifest}:accepted;
    }

    composePreview(id) {
      const manifest=this.getCandidate(id);
      if(!manifest)return {ok:false,reason:'A preview requires successful, published build outputs.'};
      if(!manifest.completeSystem)return {ok:false,reason:'Build all system targets before creating a full-system preview. Missing outputs: '+manifest.missingTargetNames.join(', ')+'. No retained baseline is selected.'};
      manifest.environment='preview';
      const published=this.publication(manifest);
      return published.ok?{ok:true,manifest:published.manifest}:published;
    }

    publication(manifest) {
      if(!manifest||typeof manifest!=='object')return {ok:false,reason:'A pinned artifact composition is required.'};
      const build=this.entries.get(manifest.buildId);
      if(!build||build.status!=='succeeded'||!build._published)return {ok:false,reason:'The referenced build has no successful published composition.'};
      const expected=this.getCandidate(build.id);
      const content={schema:manifest.schema,systemId:manifest.systemId,projectId:manifest.projectId,repository:manifest.repository,root:manifest.root,revision:manifest.revision,artifacts:manifest.artifacts};
      if(canonical(content)!==canonical(this.candidateContent(build))||digest(content)!==manifest.digest||manifest.digest!==expected.digest||manifest.id!==expected.id||manifest.ref!==build.ref)return {ok:false,reason:'The composition does not match the immutable outputs of its build.'};
      if(build.artifactDigests.some(hash=>!this.registry.has(hash)))return {ok:false,reason:'One or more immutable artifacts are missing from the registry.'};
      // Publication proves output identity, not acceptance. Return authoritative
      // receipt metadata so a caller cannot display an invented passing receipt.
      return {ok:true,buildId:build.id,manifestDigest:expected.digest,manifest:{...expected,...(manifest.environment?{environment:manifest.environment}:{})}};
    }

    admission(manifest) {
      const published=this.publication(manifest);
      if(!published.ok)return published;
      const build=this.entries.get(manifest.buildId),expected=published.manifest;
      if(!expected.completeSystem)return {ok:false,reason:'A full-system release requires every declared build target. Missing outputs: '+expected.missingTargetNames.join(', ')+'. No retained baseline is selected.'};
      const receipt=[build.verification,...build.verificationHistory].find(record=>record.status==='passed'&&canonical(record)===canonical(manifest.verification));
      if(!receipt)return {ok:false,reason:'This composition has no matching retained passing Verify receipt.'};
      if(receipt.subjectDigest!==expected.digest||canonical(receipt.artifactDigests)!==canonical(build.artifactDigests.slice().sort()))return {ok:false,reason:'Verify evidence does not match the exact composition and artifact digests.'};
      return {ok:true,buildId:build.id,manifestDigest:expected.digest,verificationId:receipt.id};
    }

    snapshot(build) {
      const value=clone(build);
      delete value._input;delete value._published;delete value._failureAt;
      value.targets.forEach(t=>{delete t.inputs;});
      Object.assign(value,this.coverage(build));
      value.time=this.time;value.persistence=this.storageAvailable?'browser_local':'memory_only';
      value.capabilities={canCancel:['queued','running'].includes(build.status),canRetry:terminal.includes(build.status),canVerify:build.status==='succeeded'&&!['running','passed'].includes(build.verification.status),canCompose:build.status==='succeeded'&&build.verification.status==='passed'&&value.completeSystem,canPreview:build.status==='succeeded'&&value.completeSystem};
      return value;
    }
    get(id) { const build=this.entries.get(id);return build?this.snapshot(build):null; }
    list(filters={}) {
      const search=clean(filters.search).toLowerCase();
      return [...this.entries.values()].filter(b=>inScope(b,filters)&&(!filters.status||filters.status==='all'||b.status===filters.status)&&(!search||`${b.id} ${b.systemName} ${b.repository} ${b.root} ${b.ref} ${b.revision} ${b.owner} ${b.title}`.toLowerCase().includes(search))).sort((a,b)=>b.createdAt-a.createdAt||Number(b.id.split('-').at(-1))-Number(a.id.split('-').at(-1))).map(b=>this.snapshot(b));
    }
    artifacts(filters={}) {
      const search=clean(filters.search).toLowerCase();
      return [...this.registry.values()].filter(a=>inScope(a,filters)&&(!search||`${a.id} ${a.digest} ${a.name} ${a.systemName} ${a.repository} ${a.revision} ${a.kind}`.toLowerCase().includes(search))).sort((a,b)=>b.createdAt-a.createdAt||a.name.localeCompare(b.name)).map(clone);
    }
    artifact(id) { return clone(this.registry.get(id)||[...this.registry.values()].find(a=>a.id===id)||null); }
    summary(filters={}) {
      const values=this.list(filters),artifacts=this.artifacts(filters);
      return {total:values.length,queued:values.filter(b=>b.status==='queued').length,running:values.filter(b=>['queued','running'].includes(b.status)).length,succeeded:values.filter(b=>b.status==='succeeded').length,failed:values.filter(b=>b.status==='failed').length,canceled:values.filter(b=>b.status==='canceled').length,verified:values.filter(b=>b.verification.status==='passed').length,verifying:values.filter(b=>b.verification.status==='running').length,artifacts:artifacts.length,cacheHits:values.reduce((sum,b)=>sum+b.cache.hits,0),time:this.time,simulated:true};
    }

    providerSnapshot(filters={}) {
      const builds=this.list(filters),artifacts=this.artifacts(filters),entities=[],relations=[];
      builds.forEach(build=>{
        const ref='build:branchline/'+build.id;
        entities.push({kind:'Build',id:build.id,ref,authority:'Flightdeck',revision:this.providerRevision,spec:{systemRef:'service:atlas/'+build.systemId,repository:build.repository,root:build.root,sourceRevision:build.revision,status:build.status,attempt:build.attempt,artifactDigests:build.artifactDigests,manifestDigest:build.manifestDigest,ownerRef:'group:atlas/'+build.systemId+'-team'},simulated:true});
        relations.push({from:ref,type:'builds',to:'service:atlas/'+build.systemId});
        build.artifactDigests.forEach(hash=>relations.push({from:ref,type:'produces',to:'artifact:branchline/'+hash}));
        if(build.verification.id){entities.push({kind:'VerificationEvidence',id:build.verification.id,ref:'verification:verify/'+build.verification.id,authority:'Verify',projectedBy:'Flightdeck',spec:clone(build.verification),simulated:true});relations.push({from:'verification:verify/'+build.verification.id,type:'evaluates',to:'composition:branchline/'+build.manifestDigest});}
      });
      artifacts.forEach(artifact=>entities.push({kind:'Artifact',id:artifact.id,ref:'artifact:branchline/'+artifact.digest,authority:'Flightdeck',spec:{digest:artifact.digest,kind:artifact.kind,targetId:artifact.targetId,systemRef:'service:atlas/'+artifact.systemId,buildId:artifact.buildId,buildIds:artifact.buildIds,provenance:artifact.provenance},simulated:true}));
      entities.forEach(entity=>{entity.entityRef=entity.ref;entity.relations=relations.filter(r=>r.from===entity.ref).map(r=>({type:r.type,targetRef:r.to}));});
      return {provider:'branchline',schema:'atlas-provider/v1',mode:'full_snapshot',cursor:'branchline-demo-'+this.providerRevision,revision:this.providerRevision,generatedAt:this.time,simulated:true,entityCount:entities.length,entities,relations,authority:{Flightdeck:['build','artifact','composition','deployment intent'],Verify:['verification policy','evidence','acceptance'],Atlas:['service identity','ownership'],Source:['repository','source revision']},delivery:{transport:'local demo projection',connected:false,commandsEndpoint:null}};
    }

    toolResult(name,args={}) {
      if(name==='builds_list'||name==='build_list')return {builds:this.list(args),summary:this.summary(args),simulated:true};
      if(name==='build_get')return this.get(args.id||args.buildId);
      if(name==='build_plan')return this.plan(args);
      if(name==='artifacts_list'||name==='artifact_list')return {artifacts:this.artifacts(args),simulated:true};
      if(name==='artifact_get')return this.artifact(args.digest||args.id);
      if(name==='release_manifest_get'||name==='build_manifest_get')return this.getCandidate(args.buildId||args.id);
      if(name==='atlas_provider_snapshot'||name==='build_provider_snapshot')return this.providerSnapshot(args);
      return {ok:false,reason:'Unknown local build projection.'};
    }

    save() {
      if(!this.storage)return;
      try{this.storage.setItem(STORAGE_KEY,JSON.stringify({schema:SCHEMA,time:this.time,sequence:this.sequence,eventSequence:this.eventSequence,providerRevision:this.providerRevision,builds:[...this.entries.values()],artifacts:[...this.registry.values()]}));this.storageAvailable=true;}catch(_){this.storageAvailable=false;}
    }

    restore() {
      if(!this.storage)return false;
      try{
        const saved=JSON.parse(this.storage.getItem(STORAGE_KEY)||'null');
        if(!saved||saved.schema!==SCHEMA||!finite(saved.time)||!Number.isInteger(saved.sequence)||!Array.isArray(saved.builds)||saved.builds.length>300||!saved.builds.length||!Array.isArray(saved.artifacts)||saved.artifacts.length>2000)return false;
        const entries=new Map(),registry=new Map(),cache=new Map();
        for(const artifact of saved.artifacts){
          const inputs=artifact?.provenance?.inputs;
          if(!inputs||typeof artifact.digest!=='string'||digest({type:'branchline-synthetic-output',inputs})!==artifact.digest||digest(inputs)!==artifact.provenance.cacheKey||!Array.isArray(artifact.buildIds)||!this.catalog.system(artifact.systemId)||registry.has(artifact.digest))return false;
          if(artifact.id!=='artifact-'+artifact.digest.slice(7,23)||artifact.systemId!==inputs.systemId||artifact.repository!==inputs.repository||artifact.root!==inputs.root||artifact.revision!==inputs.revision||artifact.targetId!==inputs.targetId||artifact.kind!==inputs.kind||!finite(artifact.createdAt)||!finite(artifact.sizeBytes)||!artifact.buildIds.every(id=>/^build-\d+$/.test(id)))return false;
          registry.set(artifact.digest,clone(artifact));cache.set(artifact.provenance.cacheKey,artifact.digest);
        }
        for(const build of saved.builds){
          if(!build||!/^build-\d+$/.test(build.id)||entries.has(build.id)||!this.catalog.system(build.systemId)||this.catalog.system(build.systemId).projectId!==build.projectId||!stateNames.includes(build.status)||!finite(build.createdAt)||!finite(build.duration)||!finite(build.elapsed)||!Array.isArray(build.targets)||!build.targets.length||!Array.isArray(build.steps)||build.steps.length!==5||!Array.isArray(build.logs)||build.logs.length>300||!Array.isArray(build.artifactDigests)||!Array.isArray(build.verificationHistory)||!build.verification||!['pending','running','passed','failed'].includes(build.verification.status)||!Array.isArray(build.verification.checks)||!this.normalizeInput(build._input).ok)return false;
          const planned=this.plan(build._input).plan,system=this.catalog.system(build.systemId);
          if(build.repository!==system.repo||build.root!==system.root||build.revision!==planned.revision||build.ref!==planned.ref||build.targets.length!==planned.targets.length||!finite(build.startedAt)||build.startedAt!==build.createdAt+3||!Number.isInteger(build.attempt)||build.attempt<1||(build._failureAt!=null&&!finite(build._failureAt)))return false;
          for(let i=0;i<build.targets.length;i++){
            const target=build.targets[i],expected=planned.targets[i];
            if(!target||!target.inputs||canonical(target.inputs)!==canonical(expected.inputs)||target.id!==expected.id||target.name!==expected.name||target.kind!==expected.kind||target.recipe!==expected.recipe||target.toolchain!==expected.toolchain||digest(target.inputs)!==target.cacheKey||digest({type:'branchline-synthetic-output',inputs:target.inputs})!==target.artifactDigest||!finite(target.duration)||target.duration<=0||!finite(target.elapsed)||!['pending','running','succeeded','cached','failed','canceled'].includes(target.status))return false;
          }
          const expectedFailureAt=planned.scenario==='compile-failure'?build.createdAt+10+Math.max(3,Math.floor(build.targets.reduce((sum,target)=>sum+target.duration,0)*.55)):null;
          if(build.scenario!==planned.scenario||build._failureAt!==expectedFailureAt||(planned.scenario==='compile-failure'&&build.status==='succeeded'))return false;
          if(build.steps.some((step,i)=>!step||step.id!==stageNames[i][0]||!finite(step.startedAt)||!finite(step.finishedAt)||!finite(step.elapsed)||!finite(step.duration)||step.duration<=0||!['pending','running','succeeded','failed','canceled'].includes(step.status))||build.logs.some(event=>!event||!finite(event.at)||typeof event.message!=='string'||typeof event.id!=='string'))return false;
          if(build.status==='succeeded'&&(!build._published||this.candidateDigest(build)!==build.manifestDigest||canonical(build.artifactDigests.slice().sort())!==canonical(build.targets.map(target=>target.artifactDigest).sort())||build.artifactDigests.some(hash=>!registry.has(hash))))return false;
          if(['passed','running','failed'].includes(build.verification.status)&&(build.verification.subjectDigest!==this.candidateDigest(build)||canonical(build.verification.artifactDigests)!==canonical(build.artifactDigests.slice().sort())))return false;
          for(const receipt of [build.verification,...build.verificationHistory]){
            if(!receipt||!['pending','running','passed','failed'].includes(receipt.status)||!Array.isArray(receipt.checks))return false;
            if(receipt.status!=='pending'&&(!finite(receipt.startedAt)||!finite(receipt.duration)||receipt.duration!==24||receipt.checks.length!==4||receipt.subjectDigest!==this.candidateDigest(build)||canonical(receipt.artifactDigests)!==canonical(build.artifactDigests.slice().sort())||receipt.checks.some((check,i)=>!check||check.id!==['provenance','contracts','idempotency','composition'][i]||!['pending','running','passed','failed'].includes(check.status))))return false;
            if(receipt.status==='passed'&&(receipt.checks.some(c=>c.status!=='passed')||!this.coverage(build).completeSystem))return false;
          }
          entries.set(build.id,clone(build));
        }
        for(const artifact of registry.values())if(artifact.buildIds.some(id=>!entries.has(id)||entries.get(id).status!=='succeeded'||!entries.get(id).artifactDigests.includes(artifact.digest)))return false;
        this.time=saved.time;this.sequence=Math.max(saved.sequence,...[...entries.keys()].map(id=>Number(id.slice(6))));this.eventSequence=Number.isInteger(saved.eventSequence)?saved.eventSequence:10000;this.providerRevision=Number.isInteger(saved.providerRevision)?saved.providerRevision:1;this.entries=entries;this.registry=registry;this.cache=cache;return true;
      }catch(_){this.storageAvailable=false;return false;}
    }

    seed() {
      const fixture=(systemId,ref,age,status,scenario='healthy',verified=false)=>{
        this.time=START-age;
        const result=this.start({systemId,ref,scenario});
        if(!result.ok)return;
        const build=this.entries.get(result.build.id);
        if(status==='canceled'){this.time=build.createdAt+17;this.updateBuild(build);this.cancel(build.id);}
        else if(status==='running'){this.time=START;this.updateBuild(build);}
        else{this.time=build.createdAt+build.duration;this.updateBuild(build);if(verified&&build.status==='succeeded'){this.verify(build.id);const receipt=build.verification;receipt.elapsed=receipt.duration;receipt.progress=100;receipt.finishedAt=receipt.startedAt+receipt.duration;receipt.status=scenario==='verification-failure'?'failed':'passed';receipt.checks.forEach((check,i)=>{check.status=scenario==='verification-failure'&&i===2?'failed':'passed';});receipt.reason=receipt.status==='passed'?'All required demo assertions passed for this exact artifact composition.':'The idempotency assertion failed for this exact artifact composition.';this.log(build,receipt.finishedAt,receipt.status==='passed'?'success':'error','verify',receipt.reason);}}
      };
      fixture('checkout','main',7200,'succeeded','healthy',true);
      fixture('fulfillment','main',6600,'succeeded','healthy',true);
      fixture('identity','main',6000,'succeeded','healthy',true);
      fixture('notifications','main',5400,'succeeded','healthy',true);
      fixture('search','main',4800,'succeeded','healthy',true);
      fixture('analytics','main',4200,'succeeded','healthy',true);
      fixture('checkout','release/receipt-pipeline',3600,'failed','compile-failure');
      fixture('fulfillment','fix/reservation-retry',3000,'succeeded','verification-failure',true);
      fixture('identity','release/session-rotation',2400,'canceled');
      fixture('notifications','release/batch-delivery',1800,'succeeded');
      fixture('search','main',1200,'succeeded','healthy',true);
      fixture('analytics','release/window-aggregation',600,'succeeded','healthy',true);
      fixture('identity','release/session-rotation-v2',180,'succeeded');
      fixture('checkout','release/retry-protection',120,'succeeded','healthy',true);
      fixture('checkout','feat/receipt-deduplication',16,'running');
      this.time=START;this.save();
    }
  }

  BranchlineBuildStore.STORAGE_KEY=STORAGE_KEY;
  BranchlineBuildStore.canonical=canonical;
  BranchlineBuildStore.sha256=sha256;
  return BranchlineBuildStore;
});
