(function (root, factory) {
  'use strict';
  const Store = factory();
  root.RunwayControlStore = root.FlightdeckControlStore = Store;
  if (typeof module === 'object' && module.exports) module.exports = Store;
})(typeof window === 'undefined' ? globalThis : window, function () {
  'use strict';
  const KEY = 'flightdeck-control-v1';
  const VERSION = 1;
  const clone = value => JSON.parse(JSON.stringify(value));
  const stable = value => value && typeof value === 'object' ? Array.isArray(value) ? '[' + value.map(stable).join(',') + ']' : '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + stable(value[k])).join(',') + '}' : JSON.stringify(value);
  // Deliberately illustrative identifiers. This is not a cryptographic implementation.
  const digest = value => { let n = 2166136261; for (const c of stable(value)) n = Math.imul(n ^ c.charCodeAt(0), 16777619); return 'sim:' + (n >>> 0).toString(16).padStart(8, '0'); };
  const scopes = (record, scope) => (!scope?.projectId || scope.projectId === 'all' || record.projectId === scope.projectId) && (!scope?.systemId || scope.systemId === 'all' || record.systemId === scope.systemId);
  const active = new Set(['applying', 'unknown']);
  const resourceDiff = r => [...new Set([...Object.keys(r.desired), ...Object.keys(r.observed)])].filter(k => stable(r.desired[k]) !== stable(r.observed[k])).map(field => ({field, desired:r.desired[field] ?? null, observed:r.observed[field] ?? null}));
  const cap = (name, status, note) => ({name, status, note});
  const check = (id, name, status, detail) => ({id, name, status, detail});
  const capabilities = (values) => ['Observe', 'Plan', 'Apply', 'Import', 'Drift', 'Recovery', 'Teardown'].map((name, i) => cap(name, values[i] || 'missing', values[i] === 'available' ? 'Modeled contract; real-account acceptance is still required.' : values[i] === 'limited' ? 'Provider-specific constraints require review.' : 'Not modeled by this adapter yet.'));

  function fixtures() {
    const time = 900;
    const providers = [
      ['cf-native','Cloudflare','native','workers/2026.12',['Workers','D1','R2','Durable Objects','Queues'],['available','available','available','limited','available','limited','limited']],
      ['terraform','Terraform / OpenTofu','engine bridge','engine-pinned/v1',['Provider resources','Remote state'],['available','available','available','available','available','limited','available']],
      ['cdk8s','cdk8s + Kubernetes','compiler','synth-pinned/v1',['Manifests','Kubernetes objects'],['available','available','available','limited','available','limited','available']],
      ['helm','Helm','release owner','release-owner/v1',['Helm releases','Hooks','CRDs'],['available','available','available','limited','available','limited','limited']],
      ['cdk','AWS CDK','stack owner','assembly-pinned/v1',['CloudFormation stacks','Assets'],['available','available','available','limited','limited','limited','limited']],
      ['alchemy','Alchemy','engine bridge','sdk-pinned/v1',['SDK-managed resources'],['available','available','limited','missing','limited','missing','limited']],
      ['vercel','Vercel','native','deployment-alias/v1',['Deployments','Aliases','Projects'],['available','available','available','limited','limited','available','limited']]
    ].map(([id,name,mode,version,resourceTypes,values]) => ({id,name,mode,version,resourceTypes,capabilities:capabilities(values),simulated:true,qualification:'Prototype only',status:id==='alchemy'?'blocked':'not_checked',lastChecked:null,preflightProgress:null,reason:id==='alchemy'?'Resource state ownership and recovery contracts require qualification.':'Run a simulated preflight to inspect permissions and lifecycle boundaries.',checks:[check('identity','Scoped identity','pending','No real credentials are present in this prototype.'),check('ownership','Mutation ownership','pending','Verify that another controller does not own the same mutation scope.'),check('artifact','Artifact integrity','pending','Admitted artifact bytes must match the release digest.'),check('recovery','Recovery contract','pending','Declare provider-specific limits before production use.')]}));
    const r = (id,name,kind,providerId,systemId,projectId,environment,physicalId,desired,observed,extra={}) => ({id,name,kind,provider:providers.find(p=>p.id===providerId).name,providerId,systemId,projectId,environment,physicalId,owner:'Runway / '+systemId,ownershipGeneration:12,stateSerial:217,desired,observed,status:stable(desired)===stable(observed)?'ready':'drifted',observedAt:time-3,protected:false,planId:null,diff:[],dependencies:[],notes:'Browser-local resource observation; no provider connection.',...extra});
    const resources = [
      r('res-hiring-edge','candidate-hub-staging','Worker','cf-native','hiring-platform','customer','staging','cloudflare/acme/workers/candidate-hub-staging',{version:'8d2a71b',compatibility:'2026-11-01',route:'staging.hire.example'},{version:'71e90ac',compatibility:'2026-11-01',route:'staging.hire.example'}),
      r('res-hiring-scheduler','scheduling-staging','Worker','cf-native','hiring-platform','customer','staging','cloudflare/acme/workers/scheduling-staging',{version:'8d2a71b',queue:'hiring-events-staging'},{version:'71e90ac',queue:'hiring-events-staging'},{dependencies:['res-hiring-availability','res-hiring-events']}),
      r('res-hiring-availability','availability-staging','Durable Object','cf-native','hiring-platform','customer','staging','cloudflare/acme/do/availability-staging',{schema:'v17',namespace:'preview-isolated'},{schema:'v17',namespace:'preview-isolated'},{protected:true,notes:'Isolated object namespace. Storage restore is not a full-system clone.'}),
      r('res-hiring-db','hiring-read-model-staging','D1 database','cf-native','hiring-platform','customer','staging','cloudflare/acme/d1/hiring-staging',{schema:'v17',dataset:'hiring-safe-v17'},{schema:'v17',dataset:'hiring-safe-v17'},{protected:true,notes:'Sanitized materialization with a separate physical database ID.'}),
      r('res-hiring-docs','candidate-documents-staging','R2 bucket','cf-native','hiring-platform','customer','staging','cloudflare/acme/r2/hiring-staging',{dataset:'hiring-safe-v17',retention:'24h'},{dataset:'hiring-safe-v17',retention:'24h'},{protected:true}),
      r('res-hiring-events','hiring-events-staging','Queue','cf-native','hiring-platform','customer','staging','cloudflare/acme/queues/hiring-events-staging',{consumer:'scheduling-staging',generation:12},{consumer:'scheduling-staging',generation:12}),
      r('res-hiring-na','candidate-hub-na','Worker','cf-native','hiring-platform','customer','prod-na','cloudflare/acme/workers/candidate-hub-na',{version:'8d2a71b',traffic:25},{version:'8d2a71b',traffic:25},{status:'blocked',planId:'cp-hiring-na',ownershipGeneration:31,stateSerial:604,notes:'A partially effective operation retains ownership until recovery is observed.'}),
      r('res-hiring-na-route','hire-na-route','Traffic route','cf-native','hiring-platform','customer','prod-na','cloudflare/acme/routes/hire-na',{candidate:'8d2a71b',baseline:'71e90ac',candidatePercent:25},{candidate:'8d2a71b',baseline:'71e90ac',candidatePercent:25},{status:'blocked',planId:'cp-hiring-na',ownershipGeneration:31,stateSerial:604}),
      r('res-gmacko-alias','worker-a shared alias','Worker','cf-native','gmacko','customer','prod-na','cloudflare/acme/workers/candidate-hub-na',{version:'gmacko-v4'},{version:'8d2a71b'},{status:'blocked',owner:'Runway / hiring-platform',ownershipGeneration:31,stateSerial:604,conflict:{owner:'Runway / hiring-platform',reason:'This logical alias resolves to a physical Worker held by Hiring platform.'},notes:'Canonical identity prevents a second system from independently mutating the same physical Worker.'}),
      r('res-checkout-ledger','checkout-ledger','Postgres database','terraform','checkout','commerce','production','aws/commerce/rds/checkout-ledger',{instance:'db.r7g.large',schema:'v18'},{instance:'db.r7g.medium',schema:'v18'},{owner:'Terraform / checkout',stateSerial:86,protected:true}),
      r('res-checkout-web','checkout-web','Vercel deployment','vercel','checkout','commerce','production','vercel/commerce/projects/checkout/alias/production',{deployment:'dpl-8fa26d9'},{deployment:'dpl-8fa26d9'},{stateSerial:88}),
      r('res-fulfillment','fulfillment-api','Helm release','helm','fulfillment','commerce','production','kubernetes/warehouse-eu/namespace/fulfillment/release/api',{chart:'1.12.4',replicas:4},{chart:'1.12.3',replicas:3},{owner:'Argo CD / warehouse',stateSerial:123,status:'blocked',conflict:{owner:'Argo CD / warehouse',reason:'Freeze the existing writer and transfer ownership before native mutation.'}}),
      r('res-identity','identity-sessions','Durable Object','alchemy','identity','customer','staging','cloudflare/acme/do/identity-sessions-staging',{schema:'v9'},{schema:'v9'},{stateSerial:42,status:'unknown',observedAt:time-90}),
      r('res-search','ranking-service','Kubernetes Deployment','cdk8s','search','intelligence','staging','kubernetes/search-staging/ns/ranking/deployment/api',{image:'rank:a65b3e9',replicas:3},{image:'rank:9d4c008',replicas:3},{stateSerial:51,notes:'cdk8s compiles manifests; the Kubernetes owner manages their lifecycle.'})
    ];
    resources.forEach(x=>x.diff=resourceDiff(x));
    const changes = ids => resources.filter(x=>ids.includes(x.id)).flatMap(x=>x.diff.map(d=>({resourceId:x.id,name:x.name,operation:'update',field:d.field,before:d.observed,after:d.desired,reason:'Converge to the admitted desired revision.',reversible:d.field!=='schema'})));
    const p = (id,name,systemId,projectId,environment,providerId,ids,extra={}) => ({id,name,systemId,projectId,environment,providerId,releaseDigest:'sim:release-'+systemId+'-8d2a71b',sourceRevision:'8d2a71b',stateSerial:Math.max(...resources.filter(x=>ids.includes(x.id)).map(x=>x.stateSerial)),currentStateSerial:Math.max(...resources.filter(x=>ids.includes(x.id)).map(x=>x.stateSerial)),providerRevision:providers.find(x=>x.id===providerId).version,policyRevision:'deployment-clearance/v4',status:'awaiting_clearance',createdAt:time-25,updatedAt:time-10,expiresAt:time+180,subjectDigest:'',artifactVerified:true,effects:'none',reason:'Review the exact target-specific changes before granting clearance.',resourceIds:ids,changes:changes(ids),clearance:{status:'pending',subjectDigest:null,expiresAt:null,actor:null,consumedAt:null},operation:null,nextScenario:'normal',...extra});
    const plans = [
      p('cp-hiring-staging','Hiring staging · resource change','hiring-platform','customer','staging','cf-native',['res-hiring-edge','res-hiring-scheduler']),
      p('cp-hiring-na','Hiring NA · partial deployment','hiring-platform','customer','prod-na','cf-native',['res-hiring-na','res-hiring-na-route'],{status:'failed',effects:'applied',reason:'Code and traffic changed before analysis failed. The target remains fenced; prepare recovery.',changes:[{resourceId:'res-hiring-na',name:'candidate-hub-na',operation:'update',field:'version',before:'71e90ac',after:'8d2a71b',reason:'Candidate version was deployed.',reversible:true}],operation:{id:'op-hiring-na-31',status:'failed',startedAt:time-80,progress:100,receipt:'sim:receipt-effectful-na',mode:'partial_failure'}}),
      p('cp-checkout-prod','Checkout · capacity change','checkout','commerce','production','terraform',['res-checkout-ledger'],{status:'stale',stateSerial:85,currentStateSerial:86,reason:'Remote state advanced from serial 85 to 86 after planning. Generate a fresh plan.'}),
      p('cp-fulfillment-prod','Fulfillment · release ownership','fulfillment','commerce','production','helm',['res-fulfillment'],{status:'blocked',reason:'Argo CD owns this release. A Runway lock cannot exclude that writer.'})
    ];
    const recoveries = [{id:'rc-hiring-na',name:'Restore Hiring NA baseline',planId:'cp-hiring-na',systemId:'hiring-platform',projectId:'customer',environment:'prod-na',status:'needs_plan',strategy:'Restore traffic, retain compatible writes',baseline:'71e90ac',candidate:'8d2a71b',currentEpoch:31,observedEpoch:31,compatible:true,reason:'A separate recovery plan must bind the failed operation and current ownership.',steps:[{id:'readback',name:'Read back effects',status:'pending',detail:'Confirm code, routing and preserved writes.'},{id:'traffic',name:'Restore baseline traffic',status:'pending',detail:'Pin the previous compatible release before changing traffic.'},{id:'observe',name:'Observe restored health',status:'pending',detail:'Collect a new recovery evidence window.'},{id:'release',name:'Release recovery fence',status:'pending',detail:'Transfer authority only after observed completion.'}],progress:0,createdAt:time-60,completedAt:null,clearance:{status:'pending',subjectDigest:null,expiresAt:null,actor:null,consumedAt:null}}];
    const runners = [
      {id:'runner-cf',name:'Cloudflare executor',provider:'Cloudflare',status:'healthy',active:0,queued:0,oldestSeconds:0,concurrency:4,lastHeartbeat:time,region:'Customer account',reason:'Fair per-target work queue; operations remain simulated.'},
      {id:'runner-iac',name:'Isolated IaC runner',provider:'Terraform / Helm / CDK',status:'healthy',active:0,queued:0,oldestSeconds:0,concurrency:2,lastHeartbeat:time,region:'Customer network',reason:'Pinned tools and scoped plan/apply identities are modeled.'},
      {id:'runner-events',name:'Event delivery',provider:'Outbox',status:'healthy',active:0,queued:0,oldestSeconds:0,concurrency:8,lastHeartbeat:time,region:'Independent pump',reason:'Readback stalls do not block event delivery.'}
    ];
    return {version:VERSION,time,sequence:0,resources,plans,recoveries,providers,runners,events:[],claims:{},stalled:false};
  }

  class FlightdeckControlStore {
    constructor(options={}) {
      this.storage=options.storage||null;
      this.catalog=options.catalog||null;
      this.flightPlans=options.flightPlans||null;
      this.persistenceAvailable=!!this.storage;
      this._state=fixtures();
      let restored=false;
      try {
        const raw=this.storage?.getItem(KEY);
        if(raw && raw.length<500000){const s=JSON.parse(raw);if(this._valid(s)){this._state=s;restored=true;}}
      }catch(_){this.persistenceAvailable=false;}
      if(!restored)this._initialize();
    }
    _valid(s){
      if(!s||s.version!==VERSION||!Number.isFinite(s.time)||s.time<0||!Number.isInteger(s.sequence)||s.sequence<0||!s.claims||typeof s.claims!=='object'||Array.isArray(s.claims))return false;
      const limits={resources:120,plans:60,recoveries:40,providers:12,runners:12,events:160};
      for(const [k,max]of Object.entries(limits))if(!Array.isArray(s[k])||s[k].length>max||s[k].some(x=>!x||typeof x.id!=='string'||x.id.length>120)||new Set(s[k].map(x=>x.id)).size!==s[k].length)return false;
      if(!s.resources.length||!s.plans.length||s.providers.length!==7||s.runners.length!==3)return false;
      if(s.resources.some(r=>!r.desired||!r.observed||Array.isArray(r.desired)||Array.isArray(r.observed)||typeof r.physicalId!=='string'||!Number.isInteger(r.stateSerial)||!Number.isInteger(r.ownershipGeneration)||!s.providers.some(p=>p.id===r.providerId)))return false;
      if(s.plans.some(p=>!Array.isArray(p.resourceIds)||!p.resourceIds.length||p.resourceIds.some(id=>!s.resources.some(r=>r.id===id))||!Array.isArray(p.changes)||!p.clearance||!Number.isFinite(p.expiresAt)))return false;
      if(s.plans.some(p=>!['awaiting_clearance','approved','applying','unknown','succeeded','failed','stale','blocked','recovered'].includes(p.status)||!['none','applied','unknown'].includes(p.effects)||!Number.isInteger(p.stateSerial)||!Number.isInteger(p.currentStateSerial)||active.has(p.status)&&(!p.operation||!Number.isFinite(p.operation.startedAt)||!['normal','lost_response','partial_failure'].includes(p.operation.mode))))return false;
      if(s.recoveries.some(r=>!s.plans.some(p=>p.id===r.planId)||!Array.isArray(r.steps)||!r.clearance))return false;
      if(s.recoveries.some(r=>!['needs_plan','awaiting_clearance','approved','running','recovered','blocked'].includes(r.status)||r.status==='running'&&!Number.isFinite(r.startedAt)||r.steps.some(step=>!step||typeof step.id!=='string'||typeof step.name!=='string')))return false;
      if(s.providers.some(p=>!Array.isArray(p.capabilities)||!Array.isArray(p.checks)))return false;
      // A saved prototype cannot turn itself into an asserted live connector.
      if(s.providers.some(p=>p.simulated!==true||p.qualification!=='Prototype only'))return false;
      for(const [physicalId,claim]of Object.entries(s.claims))if(!s.resources.some(r=>r.physicalId===physicalId)||!claim||typeof claim.planId!=='string'||!s.plans.some(p=>p.id===claim.planId))return false;
      return true;
    }
    _initialize(){
      for(const p of this._state.plans){p.subjectDigest=this._subject(p);p.resourceIds.forEach(id=>{const r=this._resource(id);if(r&&!r.planId)r.planId=p.id;});}
      const failed=this._plan('cp-hiring-na');
      this._claim(failed);
      this._event('recovery.required','Hiring NA requires recovery','Applied effects remain fenced. The original failure record is retained.','red',failed,'plans');
      this._event('plan.stale','Checkout plan became stale','State serial advanced from 85 to 86. Previous clearance cannot be reused.','amber',this._plan('cp-checkout-prod'),'plans');
      this._event('ownership.conflict','Physical target has another owner','Gmacko alias resolves to a Worker already owned by Hiring platform.','amber',this._resource('res-gmacko-alias'),'resources');
      this._event('plan.created','Staging change plan is ready','Two Worker revisions are ready for exact-subject review.','blue',this._plan('cp-hiring-staging'),'plans');
    }
    _resource(id){return this._state.resources.find(x=>x.id===id);}
    _plan(id){return this._state.plans.find(x=>x.id===id);}
    _recovery(id){return this._state.recoveries.find(x=>x.id===id);}
    _provider(id){return this._state.providers.find(x=>x.id===id);}
    _targets(p){return p.resourceIds.map(id=>this._resource(id)).filter(Boolean);}
    _subject(p){return digest({release:p.releaseDigest,source:p.sourceRevision,target:p.environment,provider:p.providerRevision,policy:p.policyRevision,state:p.stateSerial,artifactVerified:p.artifactVerified,changes:p.changes,observations:this._targets(p).map(r=>({physicalId:r.physicalId,generation:r.ownershipGeneration,observed:r.observed,stateSerial:r.stateSerial,owner:r.owner}))});}
    _event(type,title,detail,tone,record={},recordKind='plans'){
      const e={id:'ce-'+(++this._state.sequence),sequence:this._state.sequence,at:this._state.time,type,title,detail,tone,systemId:record.systemId||null,projectId:record.projectId||null,environment:record.environment||null,recordId:record.id||null,recordKind};
      this._state.events.push(e);if(this._state.events.length>160)this._state.events.splice(0,this._state.events.length-160);
      return e;
    }
    _fail(reason){return {ok:false,reason};}
    _ok(reason,record,kind){this.save();return {ok:true,reason,record:record?clone(record):undefined,kind};}
    _refreshResource(r){r.diff=resourceDiff(r);if(!['blocked','applying'].includes(r.status))r.status=r.diff.length?'drifted':'ready';}
    _claim(p){for(const r of this._targets(p))this._state.claims[r.physicalId]={planId:p.id,generation:r.ownershipGeneration};}
    _release(p){for(const r of this._targets(p))if(this._state.claims[r.physicalId]?.planId===p.id)delete this._state.claims[r.physicalId];}
    _guard(p,{clearance=false}={}){
      if(!p)return 'Select an existing resource change plan.';
      if(p.effects==='applied'||p.effects==='unknown')return 'Effects may already exist. Use readback or a separate recovery operation; ordinary apply is blocked.';
      if(!p.artifactVerified)return 'Artifact bytes do not match the admitted digest. Verify the artifact before clearance or apply.';
      if(p.stateSerial!==p.currentStateSerial)return 'State serial changed. Prepare a fresh target-specific plan before clearance.';
      if(this._state.time>=p.expiresAt)return 'This plan expired. Prepare it again against fresh state.';
      const provider=this._provider(p.providerId);
      if(!provider||provider.capabilities.find(x=>x.name==='Apply')?.status==='missing')return 'This adapter has no modeled apply contract.';
      for(const r of this._targets(p)){
        if(r.conflict)return r.conflict.reason;
        if(r.status==='unknown')return 'Resource observation is unknown. Read back the provider before planning a mutation.';
        if(this._state.time-r.observedAt>180)return 'Resource observation is stale. Refresh it and prepare the plan again.';
        const claim=this._state.claims[r.physicalId];
        if(claim&&claim.planId!==p.id)return 'The canonical physical target is held by '+claim.planId+'. Resolve its outcome before another writer.';
      }
      if(p.subjectDigest!==this._subject(p))return 'The exact plan subject changed, including remote observation or ownership. Prepare a fresh plan.';
      if(clearance&&(p.status!=='approved'||p.clearance.status!=='granted'||p.clearance.subjectDigest!==p.subjectDigest||this._state.time>=p.clearance.expiresAt||p.clearance.consumedAt!=null))return 'A current, unconsumed clearance for this exact plan is required.';
      return null;
    }
    _invalidate(p,reason){if(active.has(p.status)||p.effects!=='none')return;p.status='stale';p.clearance={status:'stale',subjectDigest:p.clearance.subjectDigest,expiresAt:p.clearance.expiresAt,actor:p.clearance.actor,consumedAt:null};p.reason=reason;p.updatedAt=this._state.time;this._event('clearance.invalidated',p.name+' needs a new plan',reason,'amber',p,'plans');}
    _prepare(p){
      if(active.has(p.status)||p.effects!=='none')return this._fail('An uncertain or effectful operation cannot be replanned away. Resolve it with readback or recovery.');
      const targets=this._targets(p);
      p.stateSerial=p.currentStateSerial=Math.max(...targets.map(r=>r.stateSerial));
      targets.forEach(r=>{r.observedAt=this._state.time;this._refreshResource(r);});
      p.changes=targets.flatMap(r=>r.diff.map(d=>({resourceId:r.id,name:r.name,operation:'update',field:d.field,before:d.observed,after:d.desired,reason:'Converge from the current observed state.',reversible:d.field!=='schema'})));
      p.createdAt=p.updatedAt=this._state.time;p.expiresAt=this._state.time+180;
      p.clearance={status:'pending',subjectDigest:null,expiresAt:null,actor:null,consumedAt:null};p.operation=null;p.subjectDigest=this._subject(p);
      const guard=this._guard(p);p.status=guard?'blocked':'awaiting_clearance';p.reason=guard||'Fresh plan prepared. Previous clearance was discarded.';
      this._event('plan.prepared',p.name+' replanned',p.reason,guard?'amber':'blue',p,'plans');return this._ok(p.reason,p,'plans');
    }
    get(kind,id){const list=this._state[kind];return Array.isArray(list)?clone(list.find(x=>x.id===id)||null):null;}
    snapshot(scope={}){
      scope=scope&&typeof scope==='object'?scope:{};
      const s=this._state;
      const resources=s.resources.filter(r=>scopes(r,scope));
      const plans=s.plans.filter(r=>scopes(r,scope));
      const recoveries=s.recoveries.filter(r=>scopes(r,scope));
      return clone({simulated:true,time:s.time,resources,plans,recoveries,providers:s.providers,runners:s.runners,events:s.events.filter(e=>!e.systemId?(!scope.systemId||scope.systemId==='all')&&(!scope.projectId||scope.projectId==='all'):scopes(e,scope)),summary:{resources:resources.length,drifted:resources.filter(r=>r.status==='drifted').length,unknown:resources.filter(r=>r.status==='unknown').length,blocked:resources.filter(r=>r.status==='blocked').length,plansAwaiting:plans.filter(p=>p.status==='awaiting_clearance').length,activeOperations:plans.filter(p=>active.has(p.status)).length+recoveries.filter(r=>r.status==='running').length,recoveries:recoveries.filter(r=>r.status!=='recovered').length,queueDepth:s.runners.reduce((n,r)=>n+r.queued,0),eventLagSeconds:0,authority:'Browser-local simulation'}});
    }
    command(type,payload={}){
      if(typeof type!=='string')return this._fail('Choose a supported control-plane action.');
      payload=payload&&typeof payload==='object'?payload:{};
      const id=typeof payload.id==='string'?payload.id:'';
      if(type==='reset'){this.reset();return this._ok('Control-plane simulation reset. Other Runway demo state is unchanged.');}
      if(type.startsWith('resource.')){
        const r=this._resource(id);if(!r)return this._fail('Select an existing resource.');
        if(type==='resource.observe'){
          if(r.status==='applying')return this._fail('This resource has an active operation. Observe the operation receipt.');
          r.observedAt=this._state.time;if(r.status==='unknown')r.status='ready';this._refreshResource(r);this._event('resource.observed','Observed '+r.name,r.conflict?.reason||'Current provider state read back in the simulation.','blue',r,'resources');return this._ok('Observation refreshed. A refresh does not grant clearance.',r,'resources');
        }
        if(type==='resource.drift'){
          if(r.status==='applying'||this._state.claims[r.physicalId])return this._fail('This target is fenced by an active or effectful operation. Resolve it first.');
          const key=Object.keys(r.observed)[0]||'revision';r.observed[key]=typeof r.observed[key]==='number'?r.observed[key]+1:String(r.observed[key])+'-manual';r.observedAt=this._state.time;this._refreshResource(r);
          this._state.plans.filter(p=>p.resourceIds.includes(id)).forEach(p=>this._invalidate(p,'Out-of-band provider drift changed the observation without changing the state serial.'));
          this._event('resource.drift','Drift detected: '+r.name,'Observation changed; state serial '+r.stateSerial+' alone cannot validate the old plan.','amber',r,'resources');return this._ok('Out-of-band drift injected. Related clearance is now stale.',r,'resources');
        }
        if(type==='resource.plan'){
          if(this._state.plans.length>=60)return this._fail('This prototype retains 60 plans. Reset the simulation to begin another scenario.');
          const existing=this._state.plans.find(p=>p.resourceIds.length===1&&p.resourceIds[0]===id&&p.effects==='none'&&!active.has(p.status));if(existing)return this._prepare(existing);
          const p={id:'cp-resource-'+(this._state.sequence+1),name:r.name+' · reconciliation',systemId:r.systemId,projectId:r.projectId,environment:r.environment,providerId:r.providerId,releaseDigest:'sim:release-'+r.systemId,sourceRevision:'8d2a71b',stateSerial:r.stateSerial,currentStateSerial:r.stateSerial,providerRevision:this._provider(r.providerId).version,policyRevision:'deployment-clearance/v4',status:'awaiting_clearance',createdAt:this._state.time,updatedAt:this._state.time,expiresAt:this._state.time+180,subjectDigest:'',artifactVerified:true,effects:'none',reason:'',resourceIds:[id],changes:[],clearance:{status:'pending'},operation:null,nextScenario:'normal'};
          this._state.plans.unshift(p);r.planId=p.id;return this._prepare(p);
        }
      }
      if(type.startsWith('plan.')){
        const p=this._plan(id);if(!p)return this._fail('Select an existing change plan.');
        if(type==='plan.prepare')return this._prepare(p);
        if(type==='plan.approve'){
          if(!['awaiting_clearance','approved'].includes(p.status))return this._fail('Prepare a current change plan before granting clearance.');
          const guard=this._guard(p);if(guard)return this._fail(guard);
          p.clearance={status:'granted',subjectDigest:p.subjectDigest,expiresAt:Math.min(p.expiresAt,this._state.time+90),actor:'You · simulated clearance',consumedAt:null};p.status='approved';p.reason='Exact plan cleared for one dispatch. Changes to its subject invalidate this grant.';p.updatedAt=this._state.time;
          this._event('clearance.granted','Clearance granted',p.name+' · '+p.subjectDigest,'green',p,'plans');return this._ok(p.reason,p,'plans');
        }
        if(type==='plan.apply'){
          const guard=this._guard(p,{clearance:true});if(guard)return this._fail(guard);
          if(!p.changes.length)return this._fail('This plan has no changes. The resource is already converged.');
          this._claim(p);p.clearance.consumedAt=this._state.time;p.clearance.status='consumed';p.status='applying';p.reason='Operation claimed. Observing provider completion.';p.updatedAt=this._state.time;p.operation={id:'op-'+p.id+'-'+(this._state.sequence+1),status:'running',startedAt:this._state.time,progress:0,receipt:null,mode:p.nextScenario||'normal'};this._targets(p).forEach(r=>r.status='applying');
          this._event('operation.claimed','Applying '+p.name,'Single dispatch recorded before simulated provider effects.','blue',p,'plans');return this._ok(p.reason,p,'plans');
        }
        if(type==='plan.invalidate'){
          if(active.has(p.status)||p.effects!=='none')return this._fail('Resolve active or applied effects before simulating a new plan state.');
          p.currentStateSerial++;this._targets(p).forEach(r=>{r.stateSerial=p.currentStateSerial;r.observedAt=this._state.time;});this._invalidate(p,'State advanced after planning. Existing clearance cannot authorize the changed subject.');return this._ok(p.reason,p,'plans');
        }
        if(type==='plan.artifact'){
          if(active.has(p.status)||p.effects!=='none')return this._fail('Artifact admission is fixed for an active or effectful operation.');
          p.artifactVerified=payload.valid===true;this._invalidate(p,p.artifactVerified?'Artifact integrity restored; prepare a fresh plan.':'Artifact bytes failed integrity verification. Dispatch is blocked.');return this._ok(p.reason,p,'plans');
        }
        if(type==='plan.scenario'){
          if(active.has(p.status)||p.effects!=='none')return this._fail('Choose the next scenario before operation dispatch.');
          if(!['normal','lost_response','partial_failure'].includes(payload.mode))return this._fail('Choose a supported fault scenario.');
          p.nextScenario=payload.mode;return this._ok('Next apply scenario: '+payload.mode.replace(/_/g,' ')+'.',p,'plans');
        }
        if(type==='plan.readback'){
          if(p.status!=='unknown')return this._fail('Readback is available for an uncertain operation.');
          this._complete(p,true);return this._ok('Provider readback observed the applied result. No second dispatch occurred.',p,'plans');
        }
      }
      if(type.startsWith('recovery.')){
        const r=this._recovery(id);if(!r)return this._fail('Select an existing recovery operation.');
        const p=this._plan(r.planId);
        if(type==='recovery.plan'){
          if(['running','recovered'].includes(r.status))return this._fail('This recovery is already running or completed.');
          if(!r.compatible){r.status='blocked';r.reason='Baseline is not compatible with current data. Forward repair and additional review are required.';return this._ok(r.reason,r,'recoveries');}
          r.observedEpoch=Math.max(...this._targets(p).map(x=>x.ownershipGeneration));r.currentEpoch=r.observedEpoch;r.status='awaiting_clearance';r.reason='Current effects and compatible baseline are bound to a new recovery subject.';r.clearance={status:'pending',subjectDigest:digest({planId:p.id,operation:p.operation?.id,epoch:r.currentEpoch,baseline:r.baseline,compatible:r.compatible}),expiresAt:null,actor:null,consumedAt:null};r.steps[0].status='succeeded';r.progress=0;
          this._event('recovery.planned','Recovery plan prepared',r.reason,'blue',r,'recoveries');return this._ok(r.reason,r,'recoveries');
        }
        if(type==='recovery.authorize'){
          if(r.status!=='awaiting_clearance'||!r.compatible)return this._fail('Prepare a compatible recovery plan before authorization.');
          const epoch=Math.max(...this._targets(p).map(x=>x.ownershipGeneration));if(epoch!==r.observedEpoch)return this._fail('Ownership changed since recovery planning. Read back and plan again.');
          r.status='approved';r.clearance.status='granted';r.clearance.expiresAt=this._state.time+90;r.clearance.actor='You · simulated recovery';r.reason='Recovery cleared independently of the failed deployment.';this._event('recovery.authorized','Recovery authorized',r.name,'green',r,'recoveries');return this._ok(r.reason,r,'recoveries');
        }
        if(type==='recovery.execute'){
          if(r.status!=='approved'||r.clearance.status!=='granted'||r.clearance.expiresAt<=this._state.time||r.clearance.consumedAt!=null||!r.compatible)return this._fail('A fresh independent recovery clearance is required.');
          if(Math.max(...this._targets(p).map(x=>x.ownershipGeneration))!==r.observedEpoch)return this._fail('Recovery ownership changed. Prepare a fresh recovery.');
          r.status='running';r.startedAt=this._state.time;r.progress=0;r.clearance.status='consumed';r.clearance.consumedAt=this._state.time;r.reason='Baseline is pinned. Restoring traffic and collecting new evidence.';r.steps[1].status='running';this._event('recovery.started','Recovery in progress',r.reason,'blue',r,'recoveries');return this._ok(r.reason,r,'recoveries');
        }
        if(type==='recovery.incompatible'){
          if(['running','recovered'].includes(r.status))return this._fail('Cannot alter compatibility during or after recovery execution.');
          r.compatible=false;r.status='blocked';r.clearance.status='stale';r.reason='Schema/data compatibility check failed. Automatic baseline restoration is blocked; forward repair needs review.';this._event('recovery.blocked','Recovery compatibility hold',r.reason,'amber',r,'recoveries');return this._ok(r.reason,r,'recoveries');
        }
      }
      if(type==='provider.preflight'||type==='provider.qualify'){
        const p=this._provider(id);if(!p)return this._fail('Choose an adapter.');
        p.preflightProgress=0;p.status='not_checked';p.reason='Running a simulated preflight; no real provider calls are made.';p.checks.forEach(c=>c.status='pending');return this._ok(p.reason,p,'providers');
      }
      if(type==='runtime.stall'){
        this._state.stalled=true;const r=this._state.runners[0];r.status='degraded';r.reason='One unknown claim is held. Other targets and the event outbox continue.';this._event('runtime.stalled','Readback stalled on one target','Fair scheduling preserves independent work and realtime event delivery.','amber',{},'runners');return this._ok(r.reason,r,'runners');
      }
      if(type==='runtime.resume'){
        this._state.stalled=false;const r=this._state.runners[0];r.status='healthy';r.reason='Readback recovered. Target scheduling is healthy.';this._event('runtime.resumed','Readback resumed','Independent event delivery remained available during the stall.','green',{},'runners');return this._ok(r.reason,r,'runners');
      }
      return this._fail('Unsupported control-plane action.');
    }
    _complete(p,readback=false){
      for(const c of p.changes){const r=this._resource(c.resourceId);if(r)r.observed[c.field]=clone(c.after);}
      p.effects='applied';p.status='succeeded';p.reason=readback?'Provider readback observed completion after a lost response.':'Desired resource state was observed after apply.';p.updatedAt=this._state.time;p.operation.status='succeeded';p.operation.progress=100;p.operation.receipt='sim:receipt-'+p.operation.id;
      const serial=Math.max(p.currentStateSerial,...this._targets(p).map(r=>r.stateSerial))+1;p.currentStateSerial=serial;
      this._targets(p).forEach(r=>{r.stateSerial=serial;r.observedAt=this._state.time;r.status='ready';this._refreshResource(r);});this._release(p);this._event('operation.observed','Observed completion: '+p.name,p.reason,'green',p,'plans');
      // A competing plan for the same physical target cannot retain a stale grant.
      const ids=new Set(this._targets(p).map(r=>r.physicalId));this._state.plans.filter(q=>q.id!==p.id&&this._targets(q).some(r=>ids.has(r.physicalId))).forEach(q=>this._invalidate(q,'Another authorized operation changed a shared physical target.'));
    }
    _partial(p){
      const first=p.changes[0];if(first){const r=this._resource(first.resourceId);r.observed[first.field]=clone(first.after);r.observedAt=this._state.time;r.stateSerial++;}
      p.status='failed';p.effects='applied';p.operation.status='failed';p.operation.progress=100;p.operation.receipt='sim:partial-'+p.operation.id;p.reason='An operation failed after resource effects were applied. Target ownership is retained for recovery.';p.updatedAt=this._state.time;this._targets(p).forEach(r=>{r.status='blocked';r.diff=resourceDiff(r);});
      const id='rc-'+p.id+'-'+this._state.sequence;
      this._state.recoveries.unshift({id,name:'Recover '+p.name,planId:p.id,systemId:p.systemId,projectId:p.projectId,environment:p.environment,status:'needs_plan',strategy:'Forward repair from observed effects',baseline:String(first?.before??'prior-compatible'),candidate:String(first?.after??p.releaseDigest),currentEpoch:Math.max(...this._targets(p).map(r=>r.ownershipGeneration)),observedEpoch:Math.max(...this._targets(p).map(r=>r.ownershipGeneration)),compatible:true,reason:p.reason,steps:[{id:'readback',name:'Read back effects',status:'pending',detail:'Preserve physical IDs and known effects.'},{id:'traffic',name:'Apply authorized repair',status:'pending',detail:'Converge the remaining resource changes.'},{id:'observe',name:'Observe repaired state',status:'pending',detail:'Require a new observation window.'},{id:'release',name:'Release recovery fence',status:'pending',detail:'Retain the original failure record.'}],progress:0,createdAt:this._state.time,completedAt:null,clearance:{status:'pending',subjectDigest:null,expiresAt:null,actor:null,consumedAt:null}});
      if(this._state.recoveries.length>40)this._state.recoveries.length=40;
      this._event('operation.partial','Effectful failure requires recovery',p.reason,'red',p,'plans');
    }
    tick(seconds=1){
      const delta=Number(seconds);if(!Number.isFinite(delta)||delta<=0)return;this._state.time+=Math.min(delta,30);
      for(const p of this._state.plans){
        if(p.status==='approved'&&p.clearance.expiresAt<=this._state.time)this._invalidate(p,'Clearance expired before dispatch. Prepare a fresh plan.');
        if(p.status!=='applying')continue;
        p.operation.progress=Math.min(100,Math.round((this._state.time-p.operation.startedAt)/12*100));
        if(p.operation.progress<100)continue;
        if(p.operation.mode==='lost_response'){
          for(const c of p.changes){const r=this._resource(c.resourceId);r.observed[c.field]=clone(c.after);r.status='unknown';r.observedAt=this._state.time;}
          p.status='unknown';p.effects='unknown';p.operation.status='unknown';p.reason='Provider response was lost after dispatch. The target is held until readback; do not retry.';this._event('operation.unknown','Provider outcome is unknown',p.reason,'amber',p,'plans');
        }else if(p.operation.mode==='partial_failure')this._partial(p);else this._complete(p);
      }
      for(const r of this._state.recoveries){
        if(r.status==='approved'&&r.clearance.expiresAt<=this._state.time){r.status='awaiting_clearance';r.clearance.status='stale';r.reason='Recovery clearance expired. Authorize the current recovery subject again.';}
        if(r.status!=='running')continue;
        r.progress=Math.min(100,Math.round((this._state.time-r.startedAt)/16*100));
        r.steps.forEach((s,i)=>{s.status=i===0||r.progress>=(i+1)*25?'succeeded':r.progress>=i*25?'running':'pending';});
        if(r.progress<100)continue;
        const p=this._plan(r.planId);
        if(r.id==='rc-hiring-na'){
          for(const x of this._targets(p)){if(x.kind==='Traffic route'){x.desired.candidatePercent=x.observed.candidatePercent=0;x.desired.baseline=x.observed.baseline=r.baseline;}else{x.desired.version=x.observed.version=r.baseline;if('traffic'in x.desired)x.desired.traffic=x.observed.traffic=0;}}
        }else{for(const c of p.changes){const x=this._resource(c.resourceId);x.observed[c.field]=clone(c.after);}}
        this._targets(p).forEach(x=>{x.status='ready';x.stateSerial++;x.ownershipGeneration++;x.observedAt=this._state.time;this._refreshResource(x);});this._release(p);
        r.status='recovered';r.completedAt=this._state.time;r.reason='Recovery completion observed. Original deployment remains failed; compatible writes are retained.';r.steps.forEach(s=>s.status='succeeded');r.receipt='sim:recovery-'+r.id;
        p.recoveryId=r.id;p.recoveryStatus='recovered'; // Preserve original failure and its effects.
        this._event('recovery.observed','Recovery observed complete',r.reason,'green',r,'recoveries');
      }
      for(const p of this._state.providers){
        if(p.preflightProgress==null)continue;p.preflightProgress=Math.min(100,p.preflightProgress+delta*25);
        p.checks.forEach((c,i)=>{if(p.preflightProgress>=(i+1)*25){c.status=p.id==='alchemy'&&c.id==='recovery'?'fail':'pass';c.detail=c.status==='fail'?'The adapter contract does not model compensating recovery yet.':'Simulated preflight passed; a real-account acceptance run is still required.';}});
        if(p.preflightProgress===100){p.status=p.checks.some(c=>c.status==='fail')?'blocked':'checked';p.lastChecked=this._state.time;p.preflightProgress=null;p.reason=p.status==='blocked'?'Simulated capability check found a missing recovery contract.':'Simulated checks completed. This adapter is not production-qualified.';this._event('provider.checked',p.name+' preflight completed',p.reason,p.status==='blocked'?'amber':'green',{},'providers');}
      }
      const operations=this._state.plans.filter(p=>p.status==='applying');
      this._state.runners.forEach((r,i)=>{r.lastHeartbeat=this._state.time;if(i===0){r.active=operations.filter(p=>p.providerId==='cf-native').length+(this._state.stalled?1:0);r.queued=this._state.plans.filter(p=>p.status==='approved'&&p.providerId==='cf-native').length;r.oldestSeconds=this._state.stalled?r.oldestSeconds+delta:0;}else if(i===1){r.active=operations.filter(p=>p.providerId!=='cf-native').length;r.queued=this._state.plans.filter(p=>p.status==='approved'&&p.providerId!=='cf-native').length;r.oldestSeconds=0;}else{r.active=0;r.queued=0;r.oldestSeconds=0;}});
      if(Math.floor(this._state.time/5)!==Math.floor((this._state.time-delta)/5))this.save();
    }
    save(){try{this.storage?.setItem(KEY,JSON.stringify(this._state));}catch(_){this.persistenceAvailable=false;}}
    reset(){this._state=fixtures();this._initialize();this.save();}
  }
  return FlightdeckControlStore;
});
