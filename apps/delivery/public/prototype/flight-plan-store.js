(function(root,factory){
  'use strict';
  const Build=typeof module==='object'&&module.exports?require('./build-store.js'):root.BranchlineBuildStore;
  const Store=factory(Build);root.FlightPlanStore=Store;
  if(typeof module==='object'&&module.exports)module.exports=Store;
})(typeof window==='undefined'?globalThis:window,function(Build){
  'use strict';
  if(!Build?.sha256)throw new Error('Flight plans require the build-store digest contract.');
  const KEY='flightdeck-flight-plans-v1',SCHEMA=1;
  const clone=v=>v==null?v:JSON.parse(JSON.stringify(v));
  const hash=v=>'sha256:'+Build.sha256(Build.canonical(v));
  const fail=reason=>({ok:false,reason});
  const complete=new Set(['succeeded','failed','cancelled','rolled_back']);
  const legKinds=new Set(['source','build','release','deploy','publish']);
  const checkTemplates=new Set(['commit','codex','build','provenance','integration','data','soak','load','health']);
  const deployStrategies=new Set(['blue-green','canary','rolling','recreate']);
  const numericLimit=c=>{const m=String(c.threshold).match(/(?:≤|<=)\s*(\d+(?:\.\d+)?)/);return m?Number(m[1]):NaN;};
  const scope=(v,s={})=>(!s.projectId||s.projectId==='all'||v.projectId===s.projectId)&&(!s.systemId||s.systemId==='all'||v.systemId===s.systemId)&&(!s.planId||s.planId===v.planId||s.planId===v.id);
  const allowedActor=['Demo operator','@gmackie','Release steward','Platform on-call'];
  const component=(id,name,provider='Workers')=>({id,name,provider});
  const workerComponents=['a','b','c','d','e'].map(x=>component('worker-'+x,'worker-'+x));
  const check=(id,name,threshold,unit,requiredSamples=1,windowSeconds=4)=>({id,name,threshold,unit,requiredSamples,windowSeconds});
  const checks={
    source:[check('commit','Commit verification','Exact source heads','revision'),check('codex','Codex validation','Approved acceptance contract','verdict')],
    build:[check('build','Build targets','All targets succeeded','outputs'),check('provenance','Artifact provenance','Pinned source and manifest','digest')],
    stage:[check('integration','Integration journeys','All required checks pass','checks',12,6),check('data','Data validation','Schema and fixture match','generation',1,4)],
    production:[check('soak','Soak test','15 seconds continuous','seconds',15,15),check('load','Load test','p95 ≤ 350 ms','ms',120,12),check('integration','Integration journeys','12 / 12 pass','checks',12,8),check('data','Data validation','Generation unchanged','generation',1,4),check('health','Health metrics','Errors ≤ 0.5%','percent',150,15)]
  };
  const clearance=(mode,items,highRisk=false)=>({mode,policyRevision:'flight-clearance/v3',requiredApprovals:1,approvers:clone(allowedActor),checks:clone(items),maxAgeSeconds:45,timeoutSeconds:300,highRisk});
  const leg=(id,name,kind,target,dependsOn,items,config={})=>({id,name,kind,target,dependsOn,components:clone(items),adapter:'Alchemy',strategy:kind==='deploy'?'blue-green':'immutable',duration:kind==='deploy'?6:kind==='build'?5:3,parallelism:2,clearance:clearance('auto',[]),...config});
  function seedDefinitions(){
    const packages=['gmackie/forgec','gmackie/kanbanger','gmackie/bob','gmackie/forgegraph','gmackie/create','herdr-app'].map((repository,i)=>({id:'package-'+(i+1),repository,ref:'main',autoBuild:true,path:i===5?'apps/herdr':'.'}));
    const stages=[
      leg('source','Source','source','Gmacko system',[],[component('source','Gmacko source','Source')]),
      leg('build','Build','build','Isolated builders',['source'],workerComponents,{clearance:clearance('auto',checks.source)}),
      leg('release','Release','release','Artifact registry',['build'],workerComponents,{clearance:clearance('auto',checks.build)}),
      leg('staging','Staging','deploy','staging',['release'],workerComponents,{clearance:clearance('auto',checks.stage)}),
      leg('prod-eu','Prod-EU','deploy','production / EU',['staging'],workerComponents,{clearance:clearance('hybrid',checks.production,true)}),
      leg('prod-na','Prod-NA','deploy','production / North America',['prod-eu'],workerComponents,{clearance:clearance('auto',checks.production)}),
      leg('publish','Publish','publish','Package registry',['prod-na'],[component('client','@gmacko/client','npm')],{clearance:clearance('auto',checks.production)})
    ];
    const gm={id:'gmacko',name:'Gmacko Flight Plan',description:'Build a coordinated system, prove staging, then deploy EU and North America before publishing the client.',owner:'@gmackie',projectId:'customer',systemId:'gmacko',sourcePackages:packages,legs:stages,configGeneration:1,dataGeneration:17,maxConcurrentLegs:2};
    const hiring=clone(gm);hiring.id='hiring-platform';hiring.name='Hiring platform';hiring.description='Candidate hub, scheduling and interviews; isolated staging before regional release.';hiring.owner='Talent platform';hiring.systemId='hiring-platform';hiring.sourcePackages=[{id:'hiring',repository:'acme/hiring-platform',ref:'main',autoBuild:true,path:'systems/hiring'}];hiring.legs.forEach(l=>{l.adapter='Flightdeck native';if(['build','release','deploy'].includes(l.kind))l.components=[component('candidate','Candidate hub'),component('scheduler','Scheduling'),component('interviews','Interviews')];});hiring.legs[0].target='Hiring platform';hiring.legs[0].components=[component('source','acme/hiring-platform','Source')];hiring.legs[6].target='Artifact registry';hiring.legs[6].components=[component('manifest','Hiring system manifest','Artifact registry')];hiring.legs[4].clearance.mode='manual';
    const commerce=clone(gm);commerce.id='commerce';commerce.name='Commerce progressive release';commerce.description='A mixed-provider flight with a Vercel frontend, Workers API and Kubernetes consumer.';commerce.owner='Commerce on-call';commerce.projectId='commerce';commerce.systemId='checkout';commerce.sourcePackages=[{id:'commerce',repository:'acme/commerce',ref:'main',autoBuild:true,path:'systems/checkout'}];commerce.legs.forEach(l=>{if(['build','release','deploy'].includes(l.kind))l.components=[component('web','Storefront','Vercel'),component('api','Checkout API'),component('consumer','Receipt consumer','Kubernetes')];l.adapter=l.kind==='deploy'?'Vercel / Wrangler / Helm':'Flightdeck native';});commerce.legs[0].target='Commerce monorepo';commerce.legs[0].components=[component('source','acme/commerce','Source')];commerce.legs[6].target='Artifact registry';commerce.legs[6].components=[component('manifest','Commerce system manifest','Artifact registry')];commerce.legs[4].clearance.mode='auto';
    return [gm,hiring,commerce];
  }
  function validate(def){
    if(!def||typeof def.name!=='string'||!def.name.trim()||def.name.length>100||typeof def.owner!=='string'||!def.owner.trim())return 'A name and accountable owner are required.';
    if(!Array.isArray(def.legs)||def.legs.length<2||def.legs.length>16)return 'A flight plan requires 2–16 legs.';
    if(!Number.isInteger(def.maxConcurrentLegs)||def.maxConcurrentLegs<1||def.maxConcurrentLegs>8)return 'Concurrent legs must be bounded between 1 and 8.';
    if(!Array.isArray(def.sourcePackages)||!def.sourcePackages.length||def.sourcePackages.length>20)return 'Declare 1–20 source packages.';
    for(const p of def.sourcePackages)if(!p.id||!p.repository||!p.ref||typeof p.ref!=='string'||/[\s\u0000-\u001f]/.test(p.ref)||p.ref.length>160)return 'Every source package needs an identity, repository and a valid ref.';
    const ids=def.legs.map(l=>l.id);if(new Set(ids).size!==ids.length||ids.some(id=>!/^[-a-z0-9]+$/.test(id)))return 'Leg identifiers must be unique lowercase slugs.';
    if(def.legs.filter(l=>l.kind==='source').length!==1)return 'This execution profile requires exactly one source leg.';
    if(def.legs.filter(l=>l.kind==='build').length!==1||def.legs.filter(l=>l.kind==='release').length!==1)return 'Declare one build leg and one release leg for the pinned system artifact.';
    for(const l of def.legs){
      if(!legKinds.has(l.kind)||!l.name||!l.target||!Array.isArray(l.dependsOn)||l.dependsOn.some(id=>!ids.includes(id)||id===l.id))return 'Each leg needs a known type, target and valid predecessor IDs.';
      if(l.kind==='deploy'?!deployStrategies.has(l.strategy):l.strategy!=='immutable')return 'Deployments support blue-green, canary, rolling or recreate; other legs use immutable outputs.';
      if(!Number.isInteger(l.parallelism)||l.parallelism<1||l.parallelism>8||!Number.isFinite(l.duration)||l.duration<1||l.duration>600)return 'Leg duration must be 1–600 seconds and parallelism 1–8.';
      if(!Array.isArray(l.components)||!l.components.length||l.components.length>20||new Set(l.components.map(c=>c.id)).size!==l.components.length||l.components.some(c=>!c.id||!c.name||!c.provider))return 'Each leg needs 1–20 uniquely identified components.';
      const c=l.clearance;if(!c||!['auto','manual','hybrid'].includes(c.mode)||!c.policyRevision||!Number.isInteger(c.requiredApprovals)||c.requiredApprovals<1||c.requiredApprovals>3||!Array.isArray(c.approvers)||new Set(c.approvers).size<c.requiredApprovals||c.approvers.some(a=>typeof a!=='string'||!a.trim())||!Array.isArray(c.checks)||c.checks.length>12||(l.dependsOn.length>0&&c.checks.length===0)||!Number.isFinite(c.maxAgeSeconds)||c.maxAgeSeconds<5||c.maxAgeSeconds>3600)return 'Every clearance needs a valid policy, evidence window and approval rule.';
      if(new Set(c.checks.map(x=>x.id)).size!==c.checks.length||c.checks.some(x=>!checkTemplates.has(x.id)||!x.name||!Number.isFinite(x.requiredSamples)||x.requiredSamples<1||!Number.isFinite(x.windowSeconds)||x.windowSeconds<1||x.windowSeconds>600))return 'Clearance checks need known unique templates and positive sample and observation requirements.';
      if(c.checks.some(x=>['health','load'].includes(x.id)&&!Number.isFinite(numericLimit(x))))return 'Health and load thresholds must contain a numeric upper bound (for example, Errors ≤ 0.5% or p95 ≤ 350 ms).';
    }
    const visiting=new Set(),seen=new Set();function visit(id){if(visiting.has(id))return false;if(seen.has(id))return true;visiting.add(id);for(const p of def.legs.find(l=>l.id===id).dependsOn)if(!visit(p))return false;visiting.delete(id);seen.add(id);return true;}if(ids.some(id=>!visit(id)))return 'Flight-plan dependencies must form an acyclic graph.';
    const source=def.legs.find(l=>l.kind==='source');if(source.dependsOn.length||def.legs.some(l=>l.id!==source.id&&!l.dependsOn.length))return 'Every non-source leg must follow the source through declared dependencies.';
    const ancestors=id=>{const result=new Set();const walk=x=>def.legs.find(l=>l.id===x).dependsOn.forEach(p=>{if(!result.has(p)){result.add(p);walk(p);}});walk(id);return result;};
    const build=def.legs.find(l=>l.kind==='build'),release=def.legs.find(l=>l.kind==='release');
    if(!ancestors(build.id).has(source.id)||!ancestors(release.id).has(build.id)||def.legs.some(l=>['deploy','publish'].includes(l.kind)&&!ancestors(l.id).has(release.id)))return 'Build must follow source; release must follow build; deployment and publication require the released artifact.';
    return null;
  }
  class FlightPlanStore{
    constructor({storage,seed=true,catalog}={}){this.catalog=catalog||null;this.storage=storage||null;this.storageAvailable=!!storage;this.time=0;this.sequence=100;this._plans=[];this._runs=[];this._targets={};this.events=[];this.definitions();if(!this.restore()&&seed)this.seed();}
    definitions(){this._plans=seedDefinitions().map(def=>{const revision={...def,revision:1,revisionId:hash(def),publishedAt:0};return {...revision,revisions:[clone(revision)],draft:null};});}
    plans(filters={}){return clone(this._plans.filter(p=>scope(p,filters)).map(p=>({...p,latestRun:this._runs.find(r=>r.planId===p.id)?.id||null,runCount:this._runs.filter(r=>r.planId===p.id).length})));}
    plan(id){return clone(this._plans.find(p=>p.id===id)||null);}
    runs(filters={}){return this._runs.filter(r=>scope(r,filters)).map(r=>this.run(r.id));}
    run(id){const r=this._runs.find(r=>r.id===id);if(!r)return null;const out=clone(r);out.clock=this.time;out.elapsed=Math.max(0,(r.finishedAt??this.time)-r.createdAt);out.summary={succeeded:r.legs.filter(l=>l.status==='succeeded').length,total:r.legs.length,failed:r.legs.filter(l=>l.status==='failed').length,running:r.legs.filter(l=>l.status==='running'||l.status==='rolling_back').length,clearances:r.legs.filter(l=>l.clearance.status==='needs_approval').length,artifactDigest:r.artifact?.digest||null};out.mode='local_simulation';return out;}
    journal(filters={}){return clone(this.events.filter(e=>scope(e,filters)).slice(0,100));}
    event(r,type,title,detail,legId,tone='blue'){const e={id:'flight-event-'+(++this.sequence),sequence:this.sequence,at:this.time,time:this.time,runId:r?.id||null,planId:r?.planId||null,systemId:r?.systemId||null,projectId:r?.projectId||null,type,title,detail,legId:legId||null,tone};if(r){r.events.unshift(e);r.events=r.events.slice(0,180);}this.events.unshift(e);this.events=this.events.slice(0,300);return e;}
    save(){if(!this.storage||this._seeding)return;try{this.storage.setItem(KEY,JSON.stringify({schema:SCHEMA,time:this.time,sequence:this.sequence,plans:this._plans,runs:this._runs,targets:this._targets,events:this.events}));this.storageAvailable=true;}catch(_){this.storageAvailable=false;}}
    restore(){if(!this.storage)return false;try{const s=JSON.parse(this.storage.getItem(KEY)||'null');if(!s||s.schema!==SCHEMA||!Number.isSafeInteger(s.time)||s.time<0||!Number.isSafeInteger(s.sequence)||!Array.isArray(s.plans)||s.plans.length>20||!Array.isArray(s.runs)||s.runs.length>80||!s.targets||!Array.isArray(s.events))return false;if(s.plans.some(p=>validate(p)||!p.revisionId||!Array.isArray(p.revisions)))return false;if(s.runs.some(r=>!s.plans.some(p=>p.id===r.planId)||!Array.isArray(r.legs)||r.legs.length>16||!r.id||!r.planSnapshot||validate(r.planSnapshot)||!Array.isArray(r.events)))return false;this.time=s.time;this.sequence=s.sequence;this._plans=s.plans;this._runs=s.runs;this._targets=s.targets;this.events=s.events.slice(0,300);for(const r of this._runs){if(complete.has(r.status))continue;r.status='held';r.holdReason='Restored browser session; review the retained run before resuming.';r.legs.forEach(l=>{if(['running','reconciling','rolling_back'].includes(l.status)){l.status='unknown';l.unknown={at:this.time,reason:'Executor session changed; readback required.'};}if(l.clearance.status==='approved'&&l.clearance.consumedAt==null){l.clearance.status='stale';l.clearance.decision=null;l.clearance.reason='Unconsumed clearance must be reevaluated after session restore.';}});this.event(r,'run.restored','Run restored in a hold','Checkpoints retained. Unknown leg outcomes must be reconciled before new dispatch.');}return true;}catch(_){this.storageAvailable=false;return false;}}
    saveDraft(id,patch={}){const p=this._plans.find(x=>x.id===id);if(!p)return fail('Unknown flight plan.');const current=clone(p.draft||p);delete current.revisions;delete current.draft;delete current.latestRun;delete current.runCount;for(const key of ['name','description','owner','legs','sourcePackages','configGeneration','dataGeneration','maxConcurrentLegs'])if(Object.hasOwn(patch,key))current[key]=clone(patch[key]);const error=validate(current);if(error)return fail(error);current.basedOn=p.revisionId;current.updatedAt=this.time;p.draft=current;this.save();return {ok:true,draft:clone(current)};}
    publishDraft(id){const p=this._plans.find(x=>x.id===id);if(!p?.draft)return fail('Save a draft before publishing a revision.');if(p.draft.basedOn!==p.revisionId)return fail('The draft was based on a superseded revision.');const d=clone(p.draft);delete d.basedOn;delete d.updatedAt;delete d.revisionId;d.revision=p.revision+1;d.publishedAt=this.time;const error=validate(d);if(error)return fail(error);d.revisionId=hash(d);const revisions=[...p.revisions,clone(d)];Object.assign(p,d,{revisions,draft:null});this.save();return {ok:true,revisionId:d.revisionId,revision:d.revision};}
    createPlan({systemId,projectId,name,owner,description}={}){
      const system=this.catalog?.system(systemId);
      if(!system)return fail('Choose an existing system from the workspace catalog.');
      if(projectId&&projectId!==system.projectId)return fail('This system belongs to a different project.');
      if(this._plans.length>=20)return fail('This local workspace supports up to 20 flight plans.');
      const title=String(name||system.name+' Flight Plan').trim();
      const id=title.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,70);
      if(!id||this._plans.some(p=>p.id===id))return fail('Choose a unique flight-plan name.');
      const executable=(system.components||[]).filter(c=>['frontend','service','worker'].includes(c.kind));
      if(!executable.length)return fail('This system needs at least one executable frontend, service or worker component.');
      const def=clone(seedDefinitions()[0]);
      Object.assign(def,{id,name:title,owner:owner||system.owner,description:description||'A staged flight for '+system.name+'. Production promotion requires current evidence and a human clearance.',systemId:system.id,projectId:system.projectId,sourcePackages:[{id:'source',repository:system.repo,ref:'main',autoBuild:true,path:system.root||'.'}],configGeneration:1,dataGeneration:1});
      for(const l of def.legs){
        l.adapter=(system.adapters||['Flightdeck native']).join(' / ');
        if(['build','release','deploy'].includes(l.kind))l.components=executable.map(c=>component(c.id,c.name,c.provider));
        if(l.kind==='source'){l.target=system.name+' system';l.components=[component('source',system.repo,'Source')];}
        if(l.kind==='publish')l.components=[component('manifest',system.name+' release manifest','Artifact registry')];
        if(l.id==='prod-eu'||l.id==='prod-na'){l.clearance.mode='manual';l.clearance.highRisk=true;}
      }
      const error=validate(def);if(error)return fail(error);
      const revision={...def,revision:1,revisionId:hash(def),publishedAt:this.time};
      const plan={...revision,revisions:[clone(revision)],draft:null};this._plans.push(plan);this.save();
      return {ok:true,planId:id,plan:clone(plan)};
    }
    createRun(planId,{scenario='healthy',sourceRevision,seedId}={}){const p=this._plans.find(x=>x.id===planId);if(!p)return fail('Unknown flight plan.');if(!['healthy','build-failure','regional-failure','stale-evidence','publish-failure'].includes(scenario))return fail('Choose a supported demonstration scenario.');if(this._runs.length>=80)return fail('This local workspace retains up to 80 flights. Reset the demo to start fresh.');if(sourceRevision&&!/^[a-f0-9]{40}$/.test(sourceRevision))return fail('Source revision must be an immutable 40-character commit.');const snapshot=clone(p);delete snapshot.revisions;delete snapshot.draft;const id=seedId||'flight-'+planId+'-'+(++this.sequence),commit=sourceRevision||Build.sha256(planId+':'+id+':main').slice(0,40);if(this._runs.some(r=>r.id===id))return fail('A flight with this identity already exists.');const r={id,planId,planName:p.name,planRevision:p.revisionId,revision:p.revision,systemId:p.systemId,projectId:p.projectId,owner:p.owner,status:'running',scenario,createdAt:this.time,finishedAt:null,sourceRevision:commit,sourcePackages:p.sourcePackages.map(x=>({...clone(x),commit:Build.sha256(x.repository+':'+x.ref+':'+commit).slice(0,40),status:'pending'})),artifact:null,planSnapshot:snapshot,configGeneration:p.configGeneration||1,dataGeneration:p.dataGeneration||1,events:[],holdReason:null,risk:'high',legs:p.legs.map(l=>({...clone(l),status:'waiting',attempt:1,startedAt:null,completedAt:null,elapsed:0,components:l.components.map(c=>({...clone(c),status:'pending',progress:0,elapsed:0,receipt:null})),history:[],rollback:null,stateEpoch:1,telemetry:'live',clearance:{...clone(l.clearance),id:'clearance-'+id+'-'+l.id,fromLegIds:clone(l.dependsOn),toLegId:l.id,status:l.dependsOn.length?'waiting':'not_required',checks:l.clearance.checks.map(c=>({...clone(c),status:'pending',value:null,samples:0,at:null,reason:'Waiting for predecessor evidence.'})),binding:null,decision:null,decisions:[],startedAt:null,consumedAt:null,reason:l.dependsOn.length?'Waiting for predecessor completion.':'Source leg starts from the pinned run inputs.'}}))};this._runs.unshift(r);this.event(r,'flight.created','Flight dispatched','Immutable plan revision '+p.revision+' and source package heads are pinned.');this._tickRun(r);this.save();return {ok:true,runId:id,run:this.run(id)};}
    binding(r,l){return hash({run:r.id,revision:r.planRevision,source:r.sourceRevision,packages:r.sourcePackages.map(p=>({id:p.id,commit:p.commit})),artifact:r.artifact?.digest||null,leg:l.id,attempt:l.attempt,predecessors:l.dependsOn.map(id=>{const x=r.legs.find(v=>v.id===id);return {id,attempt:x.attempt,receipt:x.receipt?.id||null};}),target:l.target,targetEpoch:this._targets[r.systemId+'|'+l.target]?.epoch||0,config:r.configGeneration,data:r.dataGeneration,epoch:l.stateEpoch,policy:l.clearance.policyRevision,evidence:l.clearance.checks.map(c=>({id:c.id,status:c.status,at:c.at,value:c.value,samples:c.samples}))});}
    eligible(r,l){return l.clearance.checks.every(c=>c.status==='pass'&&c.at!=null&&this.time-c.at<=l.clearance.maxAgeSeconds)&&l.dependsOn.every(id=>r.legs.find(v=>v.id===id)?.status==='succeeded');}
    _checkClearance(r,l){
      const c=l.clearance;if(c.consumedAt!=null)return;
      const predecessors=l.dependsOn.map(id=>r.legs.find(x=>x.id===id));
      if(predecessors.some(x=>['failed','cancelled','rolled_back','unknown','reconciling'].includes(x.status))){c.status='inconclusive';c.reason='A predecessor has failed, recovered, or unresolved work; downstream dispatch is blocked.';c.decision=null;return;}
      if(predecessors.some(x=>x.status!=='succeeded')){c.status='waiting';return;}
      if(!l.dependsOn.length){c.status='not_required';return;}
      if(c.status==='rejected')return;
      if(c.startedAt==null)c.startedAt=this.time;const elapsed=this.time-c.startedAt;
      const frozen=l.telemetry==='stale'||(r.scenario==='stale-evidence'&&l.id==='prod-eu');
      if(c.decision&&(frozen||l.telemetry==='low'||!this.eligible(r,l)||c.decision.binding!==this.binding(r,l)||c.decision.expiresAt<this.time)){
        c.decisions.push({...c.decision,status:'revoked',revokedAt:this.time});c.decision=null;c.approvals=[];c.status='stale';this.event(r,'clearance.revoked','Clearance revoked','Its inputs or current evidence no longer match.',l.id,'amber');
      }
      if(c.decision){c.status='approved';return;}
      for(const x of c.checks){
        if(frozen){x.status='inconclusive';x.reason='The observation source is stale. Last values cannot authorize dispatch.';continue;}
        if(l.telemetry==='low'){x.samples=Math.min(x.requiredSamples-1,Math.floor(elapsed));x.status='inconclusive';x.reason='Insufficient observations in the eligible population.';continue;}
        if(x.at!=null&&this.time-x.at>c.maxAgeSeconds){x.status='stale';x.reason='The evidence window expired. Request a new observation window.';continue;}
        x.samples=Math.min(x.requiredSamples,Math.floor(elapsed/Math.max(1,x.windowSeconds)*x.requiredSamples));
        const enough=elapsed>=x.windowSeconds&&x.samples>=x.requiredSamples;
        x.value=enough?(x.id==='health'?0.12:x.id==='load'?182:x.id==='soak'?x.windowSeconds:x.requiredSamples):null;
        const valid=!['health','load'].includes(x.id)||x.value<=numericLimit(x);
        x.status=enough?(valid?'pass':'fail'):'pending';x.at=enough?(x.at??this.time):null;
        x.reason=x.status==='pass'?'Matching synthetic evidence satisfies this policy.':x.status==='fail'?'The measured synthetic value breaches the configured upper bound.':'Collecting the required window and sample count.';
      }
      if(!this.eligible(r,l)){
        c.binding=this.binding(r,l);c.status=c.checks.some(x=>x.status==='stale')?'stale':c.checks.some(x=>x.status==='fail')?'rejected':frozen||l.telemetry==='low'?'inconclusive':'checking';
        c.reason=c.status==='stale'?'The evidence expired. Refresh before another decision.':c.status==='rejected'?'A required metric failed. A human approval cannot bypass it.':frozen?'Telemetry is stale. No automatic or human clearance can pass this gate.':l.telemetry==='low'?'Coverage is incomplete.':'Required evidence is still being collected.';
        if(elapsed>c.timeoutSeconds&&c.status!=='rejected'){c.status='inconclusive';c.reason='Clearance timed out; refresh the evidence or cancel this flight.';}return;
      }
      c.binding=this.binding(r,l);const manual=c.mode==='manual'||c.mode==='hybrid'&&(c.highRisk||r.risk==='high');
      c.status=manual?'needs_approval':'approved';c.reason=manual?'Evidence is eligible; the configured human clearance is still required.':'Policy auto-clearance granted from complete, fresh matching evidence.';
      if(!manual){c.decision={id:'clearance-receipt-'+(++this.sequence),actor:'Policy evaluator',mode:'auto',at:this.time,expiresAt:Math.min(...c.checks.map(x=>x.at+c.maxAgeSeconds),this.time+c.maxAgeSeconds),binding:c.binding,approvals:[],policyRevision:c.policyRevision};this.event(r,'clearance.auto','Auto-clearance granted',l.name+' may start with this exact artifact and evidence receipt.',l.id,'green');}
    }
    _startLeg(r,l){if(['deploy','publish'].includes(l.kind)&&!r.artifact){l.status='held';return;}const key=r.systemId+'|'+l.target;const existing=this._targets[key];if(existing?.writer&&(existing.writer!==r.id||existing.writerLeg!==l.id||existing.writerAttempt!==l.attempt)){l.status='held';l.blockedReason='Another flight or leg owns this target. Wait for its operation to finish.';return;}if(l.kind==='deploy'){this._targets[key]={...existing,writer:r.id,writerLeg:l.id,writerAttempt:l.attempt,epoch:(existing?.epoch||0)+1,digest:existing?.digest||hash({system:r.systemId,target:l.target,baseline:'v1'})};l.executionEpoch=this._targets[key].epoch;l.checkpoint={target:l.target,digest:this._targets[key].digest,components:Object.fromEntries(l.components.map(x=>[x.id,existing?.components?.[x.id]||this._targets[key].digest]))};}l.status='running';l.startedAt=this.time;l.elapsed=0;l.clearance.consumedAt=this.time;l.clearance.consumedBinding=l.clearance.decision?.binding||null;this.event(r,'leg.started',l.name+' leg started',l.target+' · attempt '+l.attempt+' · '+l.adapter,l.id);}
    _advanceLeg(r,l){const active=l.components.filter(x=>x.status==='running');let capacity=l.parallelism-active.length;for(const x of l.components){if(capacity&&x.status==='pending'){x.status='running';x.startedAt=this.time;capacity--;}}for(const [index,x] of l.components.entries()){if(x.status!=='running')continue;x.elapsed++;x.progress=Math.min(100,Math.floor(x.elapsed/(l.duration+(index%2))*100));if(x.progress<100)continue;const injected=l.injectedFailure===x.id;const scenarioFailure=r.scenario==='build-failure'&&l.kind==='build'&&index===1||r.scenario==='regional-failure'&&l.id==='prod-na'&&index===4||r.scenario==='publish-failure'&&l.kind==='publish';if(injected||scenarioFailure){x.status='failed';x.receipt={id:'component-receipt-'+(++this.sequence),at:this.time,attempt:l.attempt,status:'failed',reason:'Synthetic '+(l.kind==='publish'?'registry publication':l.kind==='build'?'compiler':'provider health')+' failure',target:l.target};l.status='failed';l.completedAt=this.time;l.failure=x.receipt;r.status='failed';r.finishedAt=this.time;for(const other of l.components)if(['running','pending'].includes(other.status))other.status='blocked';this.event(r,'leg.failed',l.name+' failed',x.name+' failed. Completed component outcomes are retained; later legs stay blocked.',l.id,'red');return;}x.status='succeeded';x.revision=r.artifact?.digest||r.sourceRevision;x.receipt={id:'component-receipt-'+(++this.sequence),at:this.time,attempt:l.attempt,status:'succeeded',target:l.target,digest:x.revision,mode:'local_simulation'};if(l.kind==='deploy'){const t=this._targets[r.systemId+'|'+l.target];t.components={...(t.components||{}),[x.id]:r.artifact.digest};}this.event(r,'component.observed',x.name+' observed',l.name+' · '+l.target+' · attempt '+l.attempt,l.id,'green');}l.elapsed++;if(l.components.every(x=>x.status==='succeeded')){l.status='succeeded';l.completedAt=this.time;l.receipt={id:'leg-receipt-'+(++this.sequence),at:this.time,attempt:l.attempt,status:'succeeded',target:l.target,artifactDigest:r.artifact?.digest||null,components:l.components.map(c=>c.receipt.id)};if(l.kind==='source')r.sourcePackages.forEach(p=>p.status='resolved');if(l.kind==='build'){const manifest={schema:1,type:'flightdeck-system-descriptor',system:r.systemId,planRevision:r.planRevision,sourceRevision:r.sourceRevision,packages:r.sourcePackages.map(({id,repository,path,commit})=>({id,repository,path,commit})),components:l.components.map(c=>({id:c.id,provider:c.provider,source:r.sourceRevision})),configGeneration:r.configGeneration};const content=Build.canonical(manifest);r.artifact={id:'artifact-'+r.id,digest:'sha256:'+Build.sha256(content),content,byteLength:new TextEncoder().encode(content).length,manifest,createdAt:this.time,published:false,kind:'System descriptor',attestation:'Synthetic provenance; no executable payload or external signature'};}if(l.kind==='release'&&r.artifact)r.artifact.published=true;if(l.kind==='deploy'){const t=this._targets[r.systemId+'|'+l.target];t.digest=r.artifact.digest;t.writer=null;}this.event(r,'leg.succeeded',l.name+' leg completed','All '+l.components.length+' components have observed outcomes. The next clearance evaluates its own evidence.',l.id,'green');}}
    _tickRun(r){
      const recovering=r.legs.some(l=>['rolling_back','reconciling'].includes(l.status));
      if(complete.has(r.status)&&!recovering)return;
      let recovered=false;
      for(const l of r.legs){
        if(l.status==='reconciling'){
          l.readback.elapsed++;
          if(l.readback.elapsed>=4){
            const target=this._targets[r.systemId+'|'+l.target];
            l.readback={...l.readback,status:'observed',completedAt:this.time,observation:target?{target:l.target,epoch:target.epoch,digest:target.digest,components:clone(target.components||{}),source:'Independent simulated provider state'}:{publishedArtifact:r.artifact?.published?r.artifact.digest:null,source:'Independent simulated registry state'},conclusion:'Partial or interrupted operation; no successful completion proof'};
            l.status='failed';l.failure={id:l.readback.id,status:'inconclusive',at:this.time,reason:l.readback.conclusion};l.unknown=null;r.status='failed';r.finishedAt=this.time;
            this.event(r,'operation.readback','Provider state observed','Readback retained provider state and partial outcomes. Recovery or a new attempt is required; this leg has not passed.',l.id,'amber');
          }
        }
        if(l.status==='rolling_back'){
          l.rollback.elapsed++;
          if(l.rollback.elapsed>=6){
            l.rollback.status='recovered';l.rollback.completedAt=this.time;l.status='rolled_back';
            const t=this._targets[r.systemId+'|'+l.target];if(t){t.digest=l.checkpoint.digest;t.components=clone(l.checkpoint.components);t.writer=null;}
            r.status='rolled_back';r.finishedAt=this.time;recovered=true;
            this.event(r,'rollback.observed','Regional recovery observed',l.target+' returned to its own retained checkpoint. The failed attempt remains failed; this flight is not a successful release.',l.id,'amber');
          }
        }
      }
      if(recovering||recovered||r.status==='held'||r.status==='cancelling')return;
      if(r.legs.some(l=>l.status==='unknown')){r.status='held';return;}
      for(const l of r.legs)if(l.status==='running')this._advanceLeg(r,l);
      if(r.status==='failed'){
        for(const l of r.legs)if(l.status==='running'){l.status='unknown';l.unknown={at:this.time,reason:'A parallel leg failed while this operation was active; provider readback is required.'};}
        return;
      }
      let active=r.legs.filter(l=>l.status==='running').length;
      for(const l of r.legs){
        if(!['waiting','awaiting_clearance','held'].includes(l.status))continue;
        this._checkClearance(r,l);
        if(l.clearance.status==='not_required'||l.clearance.status==='approved'){
          if(active<(r.planSnapshot.maxConcurrentLegs||2)){this._startLeg(r,l);if(l.status==='running')active++;}
        }else l.status=l.clearance.status==='needs_approval'?'awaiting_clearance':'waiting';
      }
      if(r.legs.every(l=>l.status==='succeeded')){r.status='succeeded';r.finishedAt=this.time;this.event(r,'flight.succeeded','Flight completed','Every leg and its clearances completed with the same immutable release artifact.','publish','green');}
      else if(r.legs.some(l=>l.status==='awaiting_clearance'))r.status='awaiting_clearance';else r.status='running';
    }
    tick(seconds=1){const n=Math.max(0,Math.min(600,Math.floor(Number(seconds)||0)));for(let i=0;i<n;i++){this.time++;for(const r of this._runs)this._tickRun(r);}if(n)this.save();return this.time;}
    command(runId,action,payload={}){const r=this._runs.find(x=>x.id===runId);if(!r)return fail('Unknown flight.');const l=r.legs.find(x=>x.id===payload.legId);let result={ok:true};
      if(action==='advance'){this.tick(payload.seconds||5);return {ok:true,run:this.run(runId)};}
      if(action==='hold'){if(complete.has(r.status))return fail('A completed flight cannot be held.');r.status='held';r.holdReason=String(payload.reason||'Held by the demo operator.').slice(0,500);this.event(r,'flight.held','Flight held',r.holdReason,null,'amber');}
      else if(action==='resume'){if(r.status!=='held')return fail('Only a held flight can resume.');if(r.legs.some(x=>['unknown','reconciling','rolling_back'].includes(x.status)))return fail('Resolve uncertain or recovering leg outcomes before resuming.');r.status='running';r.holdReason=null;this.event(r,'flight.resumed','Flight resumed','Unconsumed clearances are reevaluated before any new dispatch.');this._tickRun(r);}
      else if(action==='cancel'){if(complete.has(r.status))return fail('This flight is already terminal.');if(r.legs.some(x=>['unknown','reconciling','rolling_back'].includes(x.status)))return fail('Resolve uncertain or recovering operations before cancellation.');r.status='cancelled';r.finishedAt=this.time;r.legs.forEach(x=>{if(!complete.has(x.status)){x.history.push({attempt:x.attempt,status:'cancelled',at:this.time,components:clone(x.components)});x.status='cancelled';x.components.forEach(c=>{if(['pending','running'].includes(c.status))c.status='cancelled';});}const t=this._targets[r.systemId+'|'+x.target];if(t?.writer===r.id)t.writer=null;});this.event(r,'flight.cancelled','Flight cancelled','Further dispatch stopped. Completed external effects and observed components are retained.',null,'amber');}
      else if(['approve-clearance','reject-clearance'].includes(action)){if(!l)return fail('Choose a clearance.');this._checkClearance(r,l);const c=l.clearance;if(c.consumedAt!=null||c.status!=='needs_approval')return fail('Only a current eligible human clearance may be decided.');if(!payload.expectedBinding||payload.expectedBinding!==c.binding)return fail('The reviewed evidence binding changed. Review the current clearance.');const actor=payload.actor||'Demo operator';if(!c.approvers.includes(actor))return fail('This actor is not a configured clearance reviewer.');if(action==='reject-clearance'){c.status='rejected';c.reason=String(payload.reason||'The reviewer rejected this transition.').slice(0,500);c.decisions.push({id:'decision-'+(++this.sequence),actor,status:'rejected',binding:c.binding,at:this.time,reason:c.reason});r.status='held';r.holdReason=c.reason;this.event(r,'clearance.rejected','Clearance rejected',c.reason,l.id,'red');}else{c.approvals=c.approvals||[];if(c.approvals.some(a=>a.actor===actor&&a.binding===c.binding))return fail('This reviewer has already approved the current binding.');c.approvals=c.approvals.filter(a=>a.binding===c.binding);c.approvals.push({actor,binding:c.binding,at:this.time,reason:String(payload.reason||'Reviewed matching evidence.').slice(0,500)});if(c.approvals.length>=c.requiredApprovals){c.decision={id:'clearance-receipt-'+(++this.sequence),actor,mode:'manual',at:this.time,expiresAt:Math.min(...c.checks.map(x=>x.at+c.maxAgeSeconds),this.time+c.maxAgeSeconds),binding:c.binding,approvals:clone(c.approvals),policyRevision:c.policyRevision};c.status='approved';c.reason='Configured reviewers approved this exact evidence binding.';this.event(r,'clearance.granted','Human clearance granted',l.name+' · '+c.approvals.length+' eligible reviewer(s).',l.id,'green');}else this.event(r,'clearance.reviewed','Review recorded',(c.requiredApprovals-c.approvals.length)+' additional distinct reviewer(s) required.',l.id);}}
      else if(action==='refresh-evidence'){if(!l||l.clearance.consumedAt!=null)return fail('Refresh an unconsumed clearance only.');l.clearance.decisions.push(...(l.clearance.decision?[{...l.clearance.decision,status:'revoked',revokedAt:this.time}]:[]));l.clearance.decision=null;l.clearance.binding=null;l.clearance.approvals=[];l.clearance.startedAt=this.time;l.clearance.status='checking';l.clearance.checks.forEach(c=>Object.assign(c,{status:'pending',value:null,samples:0,at:null,reason:'New observation window.'}));l.telemetry='live';if(r.scenario==='stale-evidence')r.scenario='healthy';this.event(r,'evidence.refreshed','Fresh evidence requested','Previous evidence and approvals no longer authorize the transition.',l.id);}
      else if(action==='set-telemetry'){if(!l||!['live','stale','low'].includes(payload.mode)||l.clearance.consumedAt!=null)return fail('Choose an unconsumed clearance and a supported source mode.');if(payload.mode==='live'){const fresh=this.command(runId,'refresh-evidence',{legId:l.id});if(!fresh.ok)return fresh;}else{l.telemetry=payload.mode;this._checkClearance(r,l);}this.event(r,'evidence.source','Evidence source changed',l.name+' · '+payload.mode,l.id,'amber');}
      else if(action==='retry-leg'){if(l&&payload.expectedAttempt!==l.attempt)return fail('The reviewed leg attempt changed. Review the current failure before retrying.');if(!l||!['failed','rolled_back'].includes(l.status)||r.legs.some(x=>x.status==='running'||['unknown','reconciling','rolling_back'].includes(x.status)))return fail('Retry a failed leg only after all active or uncertain work is resolved.');if(l.kind==='deploy'&&l.rollback?.status!=='recovered')return fail('Recover the failed region to its retained checkpoint before a new deployment attempt.');l.history.push({attempt:l.attempt,status:l.status,at:this.time,components:clone(l.components),failure:clone(l.failure),rollback:clone(l.rollback)});l.attempt++;l.stateEpoch++;l.rollback=null;l.status='waiting';l.startedAt=null;l.completedAt=null;l.elapsed=0;l.components.forEach(c=>Object.assign(c,{status:'pending',elapsed:0,progress:0,receipt:null}));l.failure=null;l.injectedFailure=null;l.clearance.consumedAt=null;l.clearance.consumedBinding=null;l.clearance.decision=null;l.clearance.decisions=[];l.clearance.approvals=[];l.clearance.binding=null;l.clearance.startedAt=null;l.clearance.status='waiting';l.clearance.checks.forEach(c=>Object.assign(c,{status:'pending',at:null,samples:0,value:null}));r.scenario='healthy';r.status='running';r.finishedAt=null;this.event(r,'leg.retry','New leg attempt created','Attempt '+l.attempt+' preserves the failed attempt and requires a fresh clearance.',l.id,'amber');}
      else if(action==='rollback-leg'){if(!l||l.kind!=='deploy'||!l.checkpoint||!['failed','succeeded','unknown'].includes(l.status))return fail('Choose a deployed or failed regional leg with a retained checkpoint.');if(r.legs.some(x=>x.status==='running'||x.status==='rolling_back'||x.status==='reconciling'||x.status==='unknown'&&x.id!==l.id))return fail('Stop and reconcile other active operations before recovery.');const t=this._targets[r.systemId+'|'+l.target];if(t?.writer&&(t.writer!==r.id||t.writerLeg!==l.id||t.writerAttempt!==l.attempt))return fail('Another flight or leg owns this target.');if(t&&t.epoch!==l.executionEpoch)return fail('A newer operation changed this target. Review a new recovery plan against the current deployment.');if(l.status==='unknown')return fail('Observe the unknown outcome before requesting recovery.');l.history.push({attempt:l.attempt,status:l.status,at:this.time,components:clone(l.components),failure:clone(l.failure)});l.rollback={id:'recovery-'+(++this.sequence),status:'running',elapsed:0,startedAt:this.time,target:l.target,restoreDigest:l.checkpoint.digest,failedArtifact:r.artifact?.digest,reason:String(payload.reason||'Recover the affected region.').slice(0,500),statefulData:'Retained; no destructive database restore'};l.status='rolling_back';r.status='recovering';r.finishedAt=null;if(t){t.writer=r.id;t.writerLeg=l.id;t.writerAttempt=l.attempt;}this.event(r,'rollback.started','Regional recovery started',l.target+' returns to its own checkpoint. Other regions are not selected as rollback destinations.',l.id,'amber');}
      else if(action==='resolve-outcome'){if(!l||l.status!=='unknown')return fail('Choose a leg with an uncertain outcome.');l.status='reconciling';l.readback={id:'readback-'+(++this.sequence),status:'running',elapsed:0,startedAt:this.time};r.status='recovering';r.finishedAt=null;this.event(r,'operation.readback.requested','Provider readback requested','An independent provider-state observation is pending. New dispatch and recovery remain blocked.',l.id,'amber');}
      else if(action==='inject-failure'){if(!l||l.status!=='running')return fail('Choose an active leg.');const x=l.components.find(c=>c.id===payload.componentId)||l.components.find(c=>c.status==='running'||c.status==='pending');if(!x||x.status==='succeeded')return fail('Choose a component that has not completed.');l.injectedFailure=x.id;this.event(r,'scenario.failure','Failure scenario armed',x.name+' will return a failed synthetic result.',l.id,'amber');}
      else return fail('Unknown flight command.');this.save();return {...result,run:this.run(runId)};}
    seed(){
      this._seeding=true;
      this.createRun('gmacko',{scenario:'build-failure',seedId:'flight-gmacko-41'});this.tick(70);
      this.createRun('gmacko',{scenario:'regional-failure',seedId:'flight-gmacko-42'});
      for(let i=0;i<500;i++){
        this.tick(1);const r=this._runs.find(x=>x.id==='flight-gmacko-42');
        for(const l of r.legs)if(l.clearance.status==='needs_approval')this.command(r.id,'approve-clearance',{legId:l.id,actor:'Release steward',expectedBinding:l.clearance.binding,reason:'Seeded reviewed evidence for the reference flight.'});
        if(r.status==='failed')break;
      }
      this.createRun('hiring-platform',{scenario:'healthy',seedId:'flight-hiring-18'});
      for(let i=0;i<220;i++){this.tick(1);if(this._runs.find(r=>r.id==='flight-hiring-18').legs.some(l=>l.clearance.status==='needs_approval'))break;}
      this.createRun('commerce',{scenario:'healthy',seedId:'flight-commerce-27'});this.tick(10);
      this._seeding=false;this.save();
    }
    reset(){this.time=0;this.sequence=100;this._runs=[];this._targets={};this.events=[];this.definitions();this.seed();return {ok:true};}
  }
  FlightPlanStore.STORAGE_KEY=KEY;FlightPlanStore.validate=validate;FlightPlanStore.hash=hash;FlightPlanStore.checkTemplates=Array.from(checkTemplates);return FlightPlanStore;
});
