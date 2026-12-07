(function(root,factory){
  'use strict';
  const fixtures=typeof module==='object'&&module.exports?require('./artifact-fixtures.js'):root.BranchlineArtifactFixtures;
  const Store=factory(fixtures);
  root.BranchlineDeliveryStore=Store;
  if(typeof module==='object'&&module.exports)module.exports=Store;
})(typeof window==='undefined'?globalThis:window,function(fixtures){
  'use strict';
  const clone=v=>JSON.parse(JSON.stringify(v));
  const KEY='branchline-native-delivery-v1';
  const supported=new Set(['Workers','Durable Objects','D1','R2','Queues','Kubernetes']);
  const executable=new Set(['service','frontend','worker']);
  const aliases={'s-talent':'hiring-platform','s-hiring':'hiring-platform','s-scheduler':'hiring-platform'};
  const scoped=(record,scope={})=>(!scope.projectId||record.projectId===scope.projectId)&&(!scope.systemId||record.systemId===scope.systemId);
  const fail=reason=>({ok:false,reason});

  class BranchlineDeliveryStore {
    constructor({catalog,storage}={}){
      if(!catalog)throw new Error('A workspace catalog is required.');
      this.catalog=catalog;this.storage=storage||null;this.persistenceAvailable=!!storage;
      this.time=0;this.sequence=0;this.events=[];this.targets={};this.providerState={};
      this._artifacts=clone(fixtures);
      for(const system of catalog.systems()){
        const candidate=this._artifacts.find(a=>a.systemId===system.id&&a.channel==='candidate');
        const baseline=this._artifacts.find(a=>a.systemId===system.id&&a.channel==='baseline');
        if(!candidate||!baseline)continue;
        const native=system.id==='hiring-platform';
        const resources=system.components.map(c=>({
          id:c.id,name:c.name,kind:c.kind,provider:c.provider,input:c.adapter,
          authority:native?'Branchline':'External',supported:supported.has(c.provider),
          retain:['state','database','object-store'].includes(c.kind),
          owner:native&&c.id==='scheduling-core'?null:system.owner,
          desired:executable.has(c.kind)?system.artifact:system.schema,
          observed:executable.has(c.kind)?system.blueArtifact:system.schema,
          checkpoint:executable.has(c.kind)?system.blueArtifact:system.schema,
          externalId:'demo/'+system.id+'/staging/'+c.id
        }));
        this.targets[system.id]={id:system.id,systemId:system.id,projectId:system.projectId,name:system.name,environment:'staging',owner:system.owner,
          mode:native?'native':'migration',policy:system.policy,datasetId:system.dataset.id,datasetGeneration:1,
          stateSerial:17,observationVersion:4,authorityVersion:1,observedAt:0,leaseEpoch:0,
          resources,desiredArtifactId:candidate.id,observedArtifactId:baseline.id,nativeArtifactId:native?baseline.id:null,previousArtifactId:baseline.id,
          channels:{staging:candidate.id,production:baseline.id},plan:null,operation:null,recoveryRequired:false,
          receipts:[],promotions:[],failureHistory:[],metrics:null,metricMode:'live',regression:false,
          admission:{id:system.id==='hiring-platform'?'hire-ev42':system.id+'-admission-fixture',artifactId:candidate.id,digest:candidate.digest,datasetId:system.dataset.id,generation:1,policy:system.policy,verdict:'pass',at:0,expiresAt:900,assertions:46,source:'Synthetic verification receipt'},
          ownershipReceipt:null,phase:native?'needs-plan':'migration'
        };
        this.providerState[system.id]=Object.fromEntries(resources.map(r=>[r.id,{revision:r.observed,authority:r.authority}]));
      }
      this.restore();
      if(!this.events.length)this.emit(null,'catalog.ready','Delivery workspace ready','Immutable manifests, native Hiring state and external migration references loaded.','blue');
    }

    artifacts(scope={}){return clone(this._artifacts.filter(a=>scoped(a,scope)));}
    artifact(id){return clone(this._artifacts.find(a=>a.id===id)||null);}
    list(scope={}){return Object.values(this.targets).filter(t=>scoped(t,scope)).map(t=>this.get(t.id));}
    get(id){
      const target=this.targets[id];if(!target)return null;
      const result=clone(target);result.mode='local_simulation';result.controlMode=target.mode;
      result.nativeCount=target.resources.filter(r=>r.authority==='Branchline').length;
      result.externalCount=target.resources.length-result.nativeCount;
      result.drift=target.resources.filter(r=>r.authority==='Branchline'&&r.observed!==r.checkpoint).map(r=>r.id);
      result.gate=this.gate(target);result.planCurrent=this.planCurrent(target);
      result.observationGate=this.observationGate(id);
      result.promotionGate=this.promotionGate(id,target.desiredArtifactId,'production');
      result.events=clone(this.events.filter(e=>e.systemId===id).slice(0,20));
      result.evidenceAge=target.admission?Math.max(0,this.time-target.admission.at):null;
      result.activeSeconds=target.operation?this.time-target.operation.startedAt:0;
      return result;
    }
    journal(scope={}){return clone(this.events.filter(e=>!e.systemId||scoped(e,scope)));}
    emit(target,type,title,detail,tone='blue'){
      const event={id:'delivery-event-'+(++this.sequence),sequence:this.sequence,time:this.time,type,title,detail,tone,systemId:target?.systemId||null,projectId:target?.projectId||null};
      this.events.unshift(event);this.events=this.events.slice(0,150);return event;
    }
    save(){
      if(!this.storage)return;
      try{this.storage.setItem(KEY,JSON.stringify({schema:1,time:this.time,sequence:this.sequence,targets:this.targets,providerState:this.providerState,events:this.events}));this.persistenceAvailable=true;}catch(_){this.persistenceAvailable=false;}
    }
    restore(){
      if(!this.storage)return;
      try{
        const saved=JSON.parse(this.storage.getItem(KEY)||'null');
        if(!saved||saved.schema!==1||!Number.isFinite(saved.time)||saved.time<0||!Number.isSafeInteger(saved.sequence)||saved.sequence<0||!saved.targets||!Array.isArray(saved.events)||saved.events.length>150)return;
        const restored={};
        for(const [id,seed] of Object.entries(this.targets)){
          const t=saved.targets[id];if(!t){restored[id]=seed;continue;}
          const valid=t.id===id&&t.systemId===id&&t.projectId===seed.projectId&&t.environment==='staging'&&Array.isArray(t.resources)&&t.resources.length===seed.resources.length&&t.resources.every((r,i)=>r.id===seed.resources[i].id&&r.provider===seed.resources[i].provider&&['Branchline','External'].includes(r.authority)&&typeof r.observed==='string'&&typeof r.checkpoint==='string')&&[t.stateSerial,t.observationVersion,t.authorityVersion,t.leaseEpoch].every(n=>Number.isSafeInteger(n)&&n>=0)&&this.artifact(t.desiredArtifactId)?.systemId===id&&(!t.observedArtifactId||this.artifact(t.observedArtifactId)?.systemId===id)&&Array.isArray(t.receipts)&&Array.isArray(t.promotions)&&Array.isArray(t.failureHistory)&&t.channels&&this.artifact(t.channels.production)?.systemId===id&&this.artifact(t.channels.staging)?.systemId===id;
          if(!valid)return;
          restored[id]=clone(t);
          if(restored[id].nativeArtifactId===undefined)restored[id].nativeArtifactId=t.mode==='native'?t.observedArtifactId:null;
        }
        this.time=saved.time;this.sequence=saved.sequence;this.targets=restored;this.events=clone(saved.events);
        for(const t of Object.values(this.targets)){
          const remote=saved.providerState?.[t.id];
          this.providerState[t.id]=Object.fromEntries(t.resources.map(r=>[r.id,remote?.[r.id]&&typeof remote[r.id].revision==='string'&&['Branchline','External'].includes(remote[r.id].authority)?clone(remote[r.id]):{revision:r.observed,authority:r.authority}]));
          if(t.operation&&['running','reconciling'].includes(t.operation.status)){
            t.operation.status='unknown';t.recoveryRequired=true;t.phase='interrupted';t.leaseEpoch++;
            this.emit(t,'operation.restart','Controller session changed','The retained checkpoint must be reconciled before another operation can write.','amber');
          }
          if(t.plan&&['review','approved'].includes(t.plan.status)){t.plan.status='stale';t.plan.approval=null;}
          if(t.metrics){t.metricMode='stale';t.metrics.sourceAge=31;}
        }
      }catch(_){this.persistenceAvailable=false;}
    }

    resolveHandoff(search=''){
      const q=new URLSearchParams(search),source=(q.get('source')||'').slice(0,60),service=(q.get('service')||'').slice(0,100),target=(q.get('target')||'').slice(0,100);
      if(source!=='atlas')return null;
      const systemId=aliases[service]||null;
      return {source:'atlas',service:service||null,target:target||null,systemId,linked:!!systemId,targetLinked:false,
        status:systemId?'Demo service mapping':'Unlinked catalog reference',
        detail:systemId?(target?'Service maps to the Hiring platform demo. This Atlas target has no registered environment binding; it does not select or authorize an environment.':'Service maps to the Hiring platform demo. Catalog ownership and delivery state are separate records.'):'No service mapping is registered here. The delivery workspace stays unscoped; the inbound reference is retained.',
        authorized:false};
    }

    admissionValid(t,artifactId=t.desiredArtifactId){
      const a=this.artifact(artifactId),e=t.admission;
      return !!(a&&e&&e.verdict==='pass'&&e.artifactId===a.id&&e.digest===a.digest&&e.datasetId===t.datasetId&&e.generation===t.datasetGeneration&&e.policy===t.policy&&e.expiresAt>=this.time);
    }
    binding(t,artifactId,kind){
      return JSON.stringify({target:t.id,environment:t.environment,kind,artifact:this.artifact(artifactId)?.digest,serial:t.stateSerial,observation:t.observationVersion,authority:t.authorityVersion,policy:t.policy,dataset:t.datasetId,datasetGeneration:t.datasetGeneration,admission:t.admission?.id});
    }
    planCurrent(t){
      const p=t.plan;return !!(p&&['review','approved'].includes(p.status)&&p.expiresAt>=this.time&&p.binding===this.binding(t,p.artifactId,p.kind)&&!t.recoveryRequired&&(p.kind==='adopt'||this.admissionValid(t,p.artifactId)));
    }
    changes(t,artifactId,kind){
      const a=this.artifact(artifactId);
      return t.resources.filter(r=>kind==='adopt'?r.authority==='External'&&r.supported:r.authority==='Branchline').map(r=>{
        const spec=a.manifest.components.find(c=>c.id===r.id),after=kind==='adopt'?r.observed:spec?.revision;
        return {id:r.id,name:r.name,provider:r.provider,action:kind==='adopt'?'adopt':r.observed===after?'retain':'update',before:r.observed,after,retain:r.retain,externalId:r.externalId,authorityBefore:r.authority};
      }).filter(c=>c.action!=='retain');
    }
    createPlan(id,kind='apply',artifactId){
      const t=this.targets[id];if(!t)return fail('Unknown system.');
      if(t.recoveryRequired)return fail('Reconcile the interrupted operation and retained checkpoint first.');
      if(t.operation?.status==='running')return fail('This state domain already has an active operation.');
      if(!['apply','reconcile','recover','adopt'].includes(kind))return fail('Unknown plan operation.');
      const selected=artifactId||(kind==='recover'?t.previousArtifactId:t.desiredArtifactId),a=this.artifact(selected);
      if(!a||a.systemId!==id)return fail('The artifact belongs to a different system or is unavailable.');
      if(kind!=='adopt'&&!this.admissionValid(t,selected))return fail('A fresh verification receipt matching this artifact, dataset and policy is required.');
      const changes=this.changes(t,selected,kind);
      if(!changes.length)return fail(kind==='adopt'?'No external resources have a supported native import contract. Unmapped resources stay under their existing authority.':'No native resource changes are required. Run observations or choose another artifact.');
      const plan={id:'plan-'+(++this.sequence),kind,artifactId:selected,digest:a.digest,environment:t.environment,createdAt:this.time,expiresAt:this.time+120,stateSerial:t.stateSerial,observationVersion:t.observationVersion,policy:t.policy,binding:this.binding(t,selected,kind),changes,status:'review',approval:null,readSet:t.resources.map(r=>({id:r.id,authority:r.authority,observed:r.observed})),retained:t.resources.filter(r=>r.retain).map(r=>r.id)};
      t.plan=plan;this.emit(t,'plan.created',kind==='adopt'?'Adoption plan prepared':'Native plan prepared',changes.length+' resource operations; pinned to state '+t.stateSerial+', observed generation '+t.observationVersion+' and '+a.digest.slice(0,19)+'.');this.save();return {ok:true,plan:clone(plan)};
    }
    approve(id,planId,{writerStopped=false,checkpointRetained=false}={}){
      const t=this.targets[id];if(!t||t.plan?.id!==planId)return fail('This plan is no longer selected.');
      if(!this.planCurrent(t))return fail('The plan is stale. Replan from current observations and evidence.');
      if(t.plan.status!=='review')return fail('This plan already has a decision.');
      if(t.plan.kind==='adopt'&&(!writerStopped||!checkpointRetained))return fail('Confirm the old writer is stopped and its state checkpoint is retained before adopting resources.');
      t.plan.approval={id:'approval-'+(++this.sequence),binding:t.plan.binding,actor:'Demo operator',at:this.time,expiresAt:t.plan.expiresAt,writerStopped,checkpointRetained};t.plan.status='approved';
      this.emit(t,'plan.approved','Plan approved','Approval binds this artifact, resource ownership, policy, dataset, state version and observation generation.','green');this.save();return {ok:true};
    }
    apply(id,planId){
      const t=this.targets[id];if(!t||t.plan?.id!==planId)return fail('Select the exact approved plan.');
      if(t.operation?.status==='running'||t.recoveryRequired)return fail('This state domain is busy or requires recovery.');
      if(!this.planCurrent(t)||t.plan.status!=='approved'||t.plan.approval?.binding!==t.plan.binding)return fail('A current approval for this exact plan is required.');
      t.leaseEpoch++;t.plan.status='applying';
      t.operation={id:'operation-'+(++this.sequence),planId:t.plan.id,status:'running',startedAt:this.time,epoch:t.leaseEpoch,leaseExpiresAt:this.time+12,completed:0,total:t.plan.changes.length,nextStepAt:this.time+3,checkpoint:{stateSerial:t.stateSerial,resources:clone(t.resources),artifactId:t.observedArtifactId},journal:[]};
      t.phase='applying';t.metrics=null;
      this.emit(t,'apply.accepted','Native apply started','Flightdeck owns the operation journal and state. Completion waits for observed resource outcomes.');this.save();return {ok:true};
    }
    interrupt(id,{pendingResponse=true}={}){
      const t=this.targets[id];if(t?.operation?.status!=='running')return fail('No native operation is running.');
      const pending=pendingResponse?t.plan.changes[t.operation.completed]:null;
      if(pending){
        t.operation.pending={resourceId:pending.id,desiredRevision:pending.after,submittedAt:this.time,outcome:'unknown'};
        this.providerState[t.id][pending.id]={revision:pending.after,authority:t.plan.kind==='adopt'?'Branchline':t.resources.find(r=>r.id===pending.id).authority};
      }
      t.leaseEpoch++;t.operation.status='unknown';t.recoveryRequired=true;t.phase='interrupted';
      this.emit(t,'apply.interrupted',pending?'Runner response lost':'Execution lease lost',pending?'Further dispatch stopped. One submitted resource write has an unknown response. Read the simulated provider to resolve its outcome; the local journal is insufficient.':'The stale executor stopped before another provider dispatch. Re-read the retained state before issuing a new plan.','amber');this.save();return {ok:true};
    }
    reconcileOperation(id){
      const t=this.targets[id];if(!t?.recoveryRequired)return fail('No interrupted operation needs reconciliation.');
      const op=t.operation;
      if(op.status==='reconciling')return fail('Provider readback is already in progress.');
      op.status='reconciling';op.readbackStartedAt=this.time;op.readbackCompletesAt=this.time+4;
      this.emit(t,'recovery.readback','Provider readback started','Reading the separate synthetic provider state. The state domain stays blocked until resource identities and pending outcomes are observed.','blue');this.save();return {ok:true};
    }
    finishReconciliation(t){
      const op=t.operation,readback=[];
      for(const r of t.resources){
        const remote=this.providerState[t.id][r.id];
        if(!remote){op.status='unknown';this.emit(t,'recovery.unavailable','Provider observation unavailable','The recovery lock is retained because at least one resource could not be read.','amber');return;}
        readback.push({resourceId:r.id,revision:remote.revision,authority:remote.authority,at:this.time,source:'Synthetic provider readback'});
      }
      const beforeAuthority=t.resources.map(r=>r.authority).join('|');
      readback.forEach(o=>{const r=t.resources.find(r=>r.id===o.resourceId);r.observed=o.revision;r.authority=o.authority;r.checkpoint=o.revision;});
      if(beforeAuthority!==t.resources.map(r=>r.authority).join('|'))t.authorityVersion++;
      t.mode=t.resources.every(r=>r.authority==='Branchline')?'native':t.resources.some(r=>r.authority==='Branchline')?'mixed':'migration';
      t.receipts.unshift({id:'recovery-'+(++this.sequence),type:'interrupted-operation',verdict:'inconclusive',at:this.time,operationId:op.id,artifactId:t.plan.artifactId,stateSerial:t.stateSerial,completed:op.completed,total:op.total,journal:clone(op.journal),checkpoint:clone(op.checkpoint),pending:clone(op.pending||null),readback,resolution:'Provider outcomes observed independently; retained partial writes require a new approved plan.'});
      t.receipts=t.receipts.slice(0,30);t.stateSerial++;t.observationVersion++;t.observedAt=this.time;
      const matches=a=>t.resources.every(r=>a.manifest.components.find(c=>c.id===r.id)?.revision===r.observed);
      t.observedArtifactId=this._artifacts.find(a=>a.systemId===t.id&&matches(a))?.id||null;
      t.nativeArtifactId=this._artifacts.find(a=>a.systemId===t.id&&t.resources.filter(r=>r.authority==='Branchline').every(r=>a.manifest.components.find(c=>c.id===r.id)?.revision===r.observed))?.id||null;
      if(t.observedArtifactId===t.plan.artifactId&&t.resources.every(r=>r.authority==='Branchline')){
        t.desiredArtifactId=t.plan.artifactId;t.channels.staging=t.plan.artifactId;
        if(t.plan.kind==='recover')t.regression=false;
      }
      t.plan.status='interrupted';t.plan.approval=null;t.operation=null;t.recoveryRequired=false;t.phase='needs-plan';
      this.emit(t,'apply.reconciled','Partial outcome reconciled','Independent provider readback resolved the submitted write. Partial changes were retained; no full apply or health success was inferred.','amber');this.save();
    }
    simulateDrift(id){
      const t=this.targets[id];if(!t)return fail('Unknown system.');
      if(t.operation?.status==='running'||t.recoveryRequired)return fail('Finish or reconcile the active operation first.');
      const r=t.resources.find(r=>r.authority==='Branchline'&&executable.has(r.kind));if(!r)return fail('Adopt supported resources before testing native drift.');
      r.observed='out-of-band-revision';this.providerState[t.id][r.id].revision=r.observed;t.observationVersion++;t.observedAt=this.time;t.phase='drifted';t.metrics=null;
      this.emit(t,'state.drift','Out-of-band change observed',r.name+' differs from the retained state. Existing approvals no longer match.','amber');this.save();return {ok:true};
    }
    verifyArtifact(id,artifactId){
      const t=this.targets[id],a=this.artifact(artifactId);if(!t||a?.systemId!==id)return fail('Choose an artifact in this system.');
      if(t.operation?.status==='running'||t.recoveryRequired)return fail('Finish or reconcile the active operation before changing evidence.');
      t.admission={id:'demo-evidence-'+(++this.sequence),artifactId:a.id,digest:a.digest,datasetId:t.datasetId,generation:t.datasetGeneration,policy:t.policy,verdict:'pass',at:this.time,expiresAt:this.time+900,assertions:46,source:'Locally loaded synthetic verification receipt'};
      this.emit(t,'evidence.loaded','Demo verification receipt loaded','46 synthetic assertions match '+a.revision+', '+t.datasetId+' generation '+t.datasetGeneration+' and '+t.policy+'. No external Verify run was requested.','green');this.save();return {ok:true};
    }
    setMetricMode(id,mode){
      const t=this.targets[id];if(!t||!['live','stale','low'].includes(mode))return fail('Unknown observation mode.');
      if(!t.metrics)return fail('Apply a native plan before changing rollout observations.');
      const previous=t.metricMode;t.metricMode=mode;
      if(mode==='live'&&previous!=='live')Object.assign(t.metrics,{startedAt:this.time,elapsed:0,requests:0,tenants:0,dataReady:false,history:[]});
      this.emit(t,'telemetry.'+mode,mode==='live'?'Telemetry restored':mode==='stale'?'Telemetry source delayed':'Low coverage scenario',mode==='live'?'Fresh observations can qualify the current artifact after coverage and window requirements.':'Unavailable or insufficient observations cannot pass the deployment gate.',mode==='live'?'blue':'amber');this.save();return {ok:true};
    }
    injectRegression(id){const t=this.targets[id];if(!t?.metrics)return fail('Apply a native plan first.');t.regression=true;this.emit(t,'telemetry.regression','Candidate regression injected','Booking completion drops below the required threshold. The failed receipt remains after recovery.','red');this.save();return {ok:true};}
    acceptOwnership(id){
      const t=this.targets[id];if(!t)return fail('Unknown system.');
      t.resources.filter(r=>r.authority==='Branchline'&&!r.owner).forEach(r=>{r.owner='Talent platform · demo receipt';});
      t.ownershipReceipt={id:'demo-owner-'+(++this.sequence),at:this.time,scope:id,source:'Local fixture; Atlas is not connected'};
      this.emit(t,'ownership.receipt','Demo ownership receipt accepted','The missing scheduling owner is resolved in this local fixture. No catalog ownership was changed.','green');this.save();return {ok:true};
    }
    observationGate(id){
      const t=this.targets[id];if(!t)return fail('Unknown system.');
      if(t.operation||t.recoveryRequired)return fail('An active or unknown operation must be reconciled first.');
      if(t.resources.some(r=>r.authority!=='Branchline'))return fail('External resources prevent a complete native-system observation window.');
      if(!t.observedArtifactId||t.observedArtifactId!==t.desiredArtifactId||t.nativeArtifactId!==t.desiredArtifactId)return fail('The complete desired artifact has not been observed.');
      const a=this.artifact(t.observedArtifactId);
      if(t.resources.some(r=>r.observed!==r.checkpoint||r.observed!==a.manifest.components.find(c=>c.id===r.id)?.revision))return fail('Resource observations do not match the desired manifest.');
      if(!this.admissionValid(t,t.observedArtifactId))return fail('A current matching verification receipt is required.');
      return {ok:true,reason:'Observed composition matches the desired artifact. Begin a new empty measurement window.'};
    }
    beginObservationWindow(t){
      t.metrics={artifactId:t.nativeArtifactId,stateSerial:t.stateSerial,startedAt:this.time,lastAt:this.time,elapsed:0,requests:0,tenants:0,errors:0.13,latency:210,completion:99.2,queue:4,history:[],dataReady:false};
      t.metricMode='live';t.phase='observing';
    }
    startObservations(id){
      const gate=this.observationGate(id);if(!gate.ok)return gate;
      const t=this.targets[id];this.beginObservationWindow(t);
      this.emit(t,'observation.started','Fresh deployment observations started','The complete desired composition was independently observed. The interrupted receipt remains; health must qualify with new samples and a new window.');this.save();return {ok:true};
    }
    gate(t){
      if(t.recoveryRequired)return {verdict:'inconclusive',reason:'Interrupted operation: resource outcomes need reconciliation.'};
      if(t.resources.some(r=>r.authority==='Branchline'&&r.observed!==r.checkpoint))return {verdict:'inconclusive',reason:'Observed drift invalidates the current resource baseline.'};
      if(t.operation?.status==='running')return {verdict:'pending',reason:'Resource operations are still running.'};
      const m=t.metrics;
      if(!m)return {verdict:'inconclusive',reason:t.mode==='migration'?'External resources have not transferred state authority.':'Apply the native plan to start deployment observations.'};
      if(m.artifactId!==t.nativeArtifactId||m.stateSerial!==t.stateSerial)return {verdict:'inconclusive',reason:'Observation receipt does not match the current native artifact and state version.'};
      if(t.metricMode==='stale'||this.time-m.lastAt>30)return {verdict:'inconclusive',reason:'Telemetry is stale; the last values cannot authorize promotion.'};
      if(m.dataReady===false)return {verdict:'inconclusive',reason:'Waiting for a newly received observation after convergence or source recovery.'};
      if(m.errors>.5||m.latency>350||m.completion<98||m.queue>30)return {verdict:'fail',reason:'At least one required metric is outside its policy threshold.'};
      if(t.resources.some(r=>r.authority==='External')||!t.observedArtifactId)return {verdict:'inconclusive',reason:'Only the native subset has observations. External resource authority prevents a complete system-artifact health verdict.'};
      if(t.metricMode==='low'||m.requests<300||m.tenants<20)return {verdict:'inconclusive',reason:'Coverage is below 300 requests and 20 eligible tenants.'};
      if(m.elapsed<30)return {verdict:'pending',reason:'Collect a 30-second window after resource convergence.'};
      return {verdict:'pass',reason:'Every required metric, coverage count, freshness limit and observation window qualifies.'};
    }
    promotionGate(id,artifactId,channel='production'){
      const t=this.targets[id],a=this.artifact(artifactId);if(!t||a?.systemId!==id)return fail('Artifact and target system do not match.');
      if(!['staging','production'].includes(channel))return fail('Unknown channel.');
      if(t.operation?.status==='running'||t.recoveryRequired)return fail('An active or interrupted state operation blocks promotion.');
      if(t.channels[channel]===artifactId)return fail('This channel already references the same immutable artifact.');
      if(!this.admissionValid(t,artifactId))return fail('Load a fresh verification receipt for this artifact, dataset and policy.');
      if(channel==='production'){
        if(t.resources.some(r=>r.authority==='External'))return fail('External resources still own part of this system. Complete and verify ownership migration before native production promotion.');
        if(t.resources.some(r=>!r.owner))return fail('Scheduling has no accountable owner. A matching ownership receipt is required.');
        if(t.observedArtifactId!==artifactId||this.gate(t).verdict!=='pass')return fail('This artifact must be applied and pass current deployment observations before production promotion.');
      }
      return {ok:true,reason:'The same manifest digest will be promoted; no rebuild or deployment is implied.'};
    }
    promote(id,artifactId,channel,expectedCurrent){
      const t=this.targets[id];if(!t||t.channels[channel]!==expectedCurrent)return fail('The channel changed. Review the current promotion again.');
      const gate=this.promotionGate(id,artifactId,channel);if(!gate.ok)return gate;
      const a=this.artifact(artifactId),previous=t.channels[channel];t.channels[channel]=artifactId;
      if(channel==='staging'){t.desiredArtifactId=artifactId;if(t.plan&&['review','approved'].includes(t.plan.status))t.plan.status='stale';}
      const receipt={id:'promotion-'+(++this.sequence),channel,from:previous,to:artifactId,digest:a.digest,at:this.time,admissionId:t.admission.id,policy:t.policy,stateSerial:t.stateSerial,actor:'Demo operator'};
      t.promotions.unshift(receipt);t.promotions=t.promotions.slice(0,30);
      this.emit(t,'artifact.promoted','Artifact promoted to '+channel,a.digest+' is unchanged. The channel pointer moved; no serving resources were changed.','green');this.save();return {ok:true,receipt:clone(receipt)};
    }
    tick(seconds=1){
      if(!Number.isFinite(seconds)||seconds<0||seconds>3600)throw new Error('tick requires 0–3600 finite seconds');
      for(let n=0;n<Math.ceil(seconds);n++){
        const delta=Math.min(1,seconds-n);if(delta<=0)break;this.time+=delta;
        for(const t of Object.values(this.targets)){
          const op=t.operation;
          if(op?.status==='reconciling'&&this.time>=op.readbackCompletesAt){this.finishReconciliation(t);continue;}
          if(op?.status==='running'){
            if(op.epoch!==t.leaseEpoch||op.leaseExpiresAt<this.time){this.interrupt(t.id,{pendingResponse:false});continue;}
            op.leaseExpiresAt=this.time+12;
            if(this.time>=op.nextStepAt){
              const change=t.plan.changes[op.completed],r=t.resources.find(r=>r.id===change.id);
              this.providerState[t.id][r.id]={revision:change.after,authority:t.plan.kind==='adopt'?'Branchline':r.authority};
              r.observed=change.after;r.checkpoint=change.after;if(t.plan.kind==='adopt')r.authority='Branchline';
              op.completed++;op.nextStepAt=this.time+3;
              op.journal.push({resource:r.id,observed:r.observed,authority:r.authority,at:this.time});
              this.emit(t,'resource.observed',r.name+' observed',change.action+' completed in the local simulator; '+op.completed+' / '+op.total+' resource outcomes recorded.','green');
              if(op.completed===op.total){
                const p=t.plan;t.stateSerial++;t.observationVersion++;t.observedAt=this.time;
                if(p.kind==='adopt'){t.authorityVersion++;t.mode=t.resources.every(r=>r.authority==='Branchline')?'native':'mixed';}
                else{t.previousArtifactId=t.nativeArtifactId||t.previousArtifactId;t.nativeArtifactId=p.artifactId;t.observedArtifactId=t.resources.every(r=>r.authority==='Branchline')?p.artifactId:null;t.desiredArtifactId=p.artifactId;t.channels.staging=p.artifactId;t.resources.forEach(r=>{const c=this.artifact(p.artifactId).manifest.components.find(c=>c.id===r.id);if(r.authority==='Branchline'&&c)r.desired=c.revision;});}
                t.receipts.unshift({id:'apply-receipt-'+(++this.sequence),type:p.kind,verdict:'observed',at:this.time,operationId:op.id,planId:p.id,artifactId:p.artifactId,digest:p.digest,stateSerial:t.stateSerial,journal:clone(op.journal),checkpoint:clone(op.checkpoint)});t.receipts=t.receipts.slice(0,30);
                p.status='applied';p.approval=null;t.operation=null;t.phase=p.kind==='adopt'?'needs-plan':'observing';
                if(p.kind!=='adopt'){if(p.kind==='recover')t.regression=false;this.beginObservationWindow(t);}
                this.emit(t,'apply.observed',p.kind==='adopt'?'Native ownership recorded':t.observedArtifactId?'Resource convergence observed':'Native subset convergence observed',p.kind==='adopt'?'Supported resource identities now belong to Branchline. A separate desired-state plan applies changes.':'State '+t.stateSerial+' committed. Fresh metric observations are required before promotion.','green');
              }
              this.save();
            }
          }
          const m=t.metrics;
          if(m&&t.metricMode!=='stale'){
            m.elapsed=this.time-m.startedAt;m.lastAt=this.time;m.dataReady=true;
            m.requests=t.metricMode==='low'?Math.min(90,Math.floor(m.elapsed*3)):Math.floor(m.elapsed*14);
            m.tenants=t.metricMode==='low'?Math.min(4,Math.floor(m.elapsed/4)):Math.min(52,Math.floor(m.elapsed*1.2));
            m.errors=Number((.12+Math.sin(this.time*.13)*.025).toFixed(2));m.latency=Math.round(210+Math.sin(this.time*.15)*18);m.completion=t.regression?93.4:Number((99.2+Math.sin(this.time*.1)*.12).toFixed(2));m.queue=Number((4+Math.sin(this.time*.2)*.9).toFixed(1));
            m.history.push({time:this.time,errors:m.errors,latency:m.latency,completion:m.completion,queue:m.queue});if(m.history.length>50)m.history.shift();
            const gate=this.gate(t);
            if(gate.verdict==='fail'&&!t.failureHistory.some(f=>f.stateSerial===t.stateSerial)){t.failureHistory.unshift({id:'failure-'+(++this.sequence),at:this.time,artifactId:m.artifactId,stateSerial:m.stateSerial,metrics:clone(m),verdict:'fail'});this.emit(t,'gate.failed','Deployment metric gate failed','The failed observation receipt is retained through recovery.','red');this.save();}
            if(gate.verdict==='pass'&&t.phase!=='verified'){t.phase='verified';this.emit(t,'gate.qualified','Deployment metrics qualified','30 seconds, at least 300 requests and 20 tenants; all four metrics satisfy the pinned illustrative policy.','green');this.save();}
          }
        }
      }
      return this.list();
    }
  }
  return BranchlineDeliveryStore;
});
