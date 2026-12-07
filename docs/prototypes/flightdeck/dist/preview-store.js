(function (root, factory) {
  'use strict';
  const Store = factory();
  root.BranchlinePreviewStore = Store;
  if (typeof module === 'object' && module.exports) module.exports = Store;
})(typeof window === 'undefined' ? globalThis : window, function () {
  'use strict';
  const STORAGE_KEY = 'branchline-preview-environments-v1';
  const SCHEMA = 1;
  const START = Date.UTC(2026, 11, 6, 15, 0, 0) / 1000;
  const clone = value => JSON.parse(JSON.stringify(value));
  const clean = value => typeof value === 'string' ? value.trim() : '';
  const activeStates = ['provisioning', 'ready', 'suspended', 'destroying', 'destroyed'];
  const verificationStates = ['pending', 'running', 'passed', 'failed', 'invalidated'];
  const countOr = (value, fallback) => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback;
  const contract = system => {
    const components = system.components || [];
    return {
      queue:components.some(component => component.kind === 'queue'),
      worker:components.some(component => component.kind === 'worker'),
      objects:components.some(component => ['object-store','storage'].includes(component.kind)),
      database:components.some(component => component.kind === 'database'),
      sandbox:components.some(component => ['sandbox','boundary'].includes(component.kind))
    };
  };
  const projectNames = {commerce:'Commerce', customer:'Customer platform', intelligence:'Intelligence'};
  const fallbackSystems = {
    checkout:{id:'checkout', projectId:'commerce', name:'Checkout', owner:'Maya Chen', journey:'Complete checkout', dataset:{name:'Commerce shape', source:'Approved commerce export', rows:128400, objects:3840}, components:[['web','Storefront','service','Vercel'],['api','Checkout API','service','Workers'],['sessions','Session coordinator','state','Durable Objects'],['orders','Order store','database','D1'],['queue','Receipt queue','queue','Queues'],['consumer','Receipt consumer','service','Kubernetes / Helm'],['assets','Product assets','storage','R2'],['ledger','Ledger','database','Postgres']]},
    fulfillment:{id:'fulfillment', projectId:'commerce', name:'Fulfillment', owner:'Jordan Lee', journey:'Reserve and dispatch an order', dataset:{name:'Fulfillment shape',source:'Approved warehouse export',rows:84200,objects:560},components:[['api','Fulfillment API','service','Kubernetes / Helm'],['inventory','Inventory','database','Postgres'],['queue','Dispatch queue','queue','SQS / CDK'],['labels','Shipment labels','storage','S3']]},
    identity:{id:'identity',projectId:'customer',name:'Identity',owner:'Priya Shah',journey:'Sign in and revoke a session',dataset:{name:'Identity shape',source:'Approved identity export',rows:96000,objects:120},components:[['web','Sign-in interface','service','Vercel'],['api','Identity API','service','Workers'],['sessions','Session ownership','state','Durable Objects'],['users','Synthetic identities','database','D1'],['audit','Audit archive','storage','R2']]},
    notifications:{id:'notifications',projectId:'customer',name:'Notifications',owner:'Alex Rivera',journey:'Deliver an eligible notification',dataset:{name:'Notification shape',source:'Approved event export',rows:214000,objects:620},components:[['api','Notification API','service','Workers / Alchemy'],['queue','Delivery queue','queue','Queues'],['worker','Delivery consumer','service','Workers'],['preferences','Preferences','database','Turso'],['capture','Mail capture','boundary','Sandbox']]},
    search:{id:'search',projectId:'intelligence',name:'Search',owner:'Sam Patel',journey:'Index a document and retrieve it',dataset:{name:'Search shape',source:'Approved catalog export',rows:174000,objects:9200},components:[['api','Search API','service','Kubernetes / Helm'],['index','Search index','database','Postgres'],['queue','Index work','queue','Queues'],['documents','Documents','storage','S3 / Terraform']]},
    analytics:{id:'analytics',projectId:'intelligence',name:'Analytics',owner:'Jamie Wu',journey:'Ingest an event and reconcile totals',dataset:{name:'Analytics shape',source:'Approved aggregate export',rows:356000,objects:2400},components:[['ingest','Event ingestion','service','Workers'],['buffer','Event buffer','queue','Queues'],['worker','Aggregate worker','service','Kubernetes / Helm'],['warehouse','Aggregates','database','Postgres'],['archive','Event archive','storage','R2']]}
  };
  const scenarioNames = {
    checkout:['Complete a checkout across the full system','Retry a lost commit response without a second order','Redeliver a receipt without a second notification'],
    fulfillment:['Reserve stock and dispatch an order','Repeat a reservation without a second stock decrement','Recover a dispatch consumer without a second shipment'],
    identity:['Sign in, rotate credentials, and revoke a session','Repeat session revocation without restoring access','Replay an identity event without a second side effect'],
    notifications:['Resolve preferences and capture an eligible message','Retry delivery without sending a second message','Redeliver a queue item without a duplicate receipt'],
    search:['Index a document and retrieve the expected revision','Retry an index write without a second document','Replay index work without reverting the current revision'],
    analytics:['Ingest events and reconcile aggregate totals','Retry an event without double-counting the total','Recover the aggregation consumer without a second increment']
  };

  class BranchlinePreviewStore {
    constructor(options = {}) {
      this.catalog = options.catalog || null;
      this.builds = options.builds || null;
      this.storage = options.storage || null;
      this.time = START;
      this.sequence = 300;
      this.eventSequence = 0;
      this.entries = new Map();
      this.storageAvailable = Boolean(this.storage);
      if (!this.restore()) this.seed();
    }

    system(id) {
      let found;
      if (this.catalog && typeof this.catalog.system === 'function') {
        try { found = this.catalog.system(id); } catch (_) {}
        return found || null;
      }
      const fallback = fallbackSystems[id];
      if (!fallback) return null;
      const value = clone(fallback);
      value.components = value.components.map(([key, name, kind, provider]) => ({id:key,name,kind,provider,adapter:provider}));
      return value;
    }

    projectName(id) {
      try { return this.catalog?.project(id)?.name || projectNames[id] || id; }
      catch (_) { return projectNames[id] || id; }
    }

    save() {
      if (!this.storage) return;
      try {
        this.storage.setItem(STORAGE_KEY, JSON.stringify({schema:SCHEMA,time:this.time,sequence:this.sequence,eventSequence:this.eventSequence,entries:[...this.entries.values()]}));
        this.storageAvailable = true;
      } catch (_) { this.storageAvailable = false; }
    }

    restore() {
      if (!this.storage) return false;
      try {
        const saved = JSON.parse(this.storage.getItem(STORAGE_KEY) || 'null');
        if (!saved || saved.schema !== SCHEMA || !Number.isFinite(saved.time) || !Number.isInteger(saved.sequence) || !Array.isArray(saved.entries) || !saved.entries.length || saved.entries.length > 500) return false;
        const map = new Map();
        for (const env of saved.entries) {
          if (!env || typeof env.id !== 'string' || !/^[a-z0-9-]{1,100}$/.test(env.id) || map.has(env.id) || !this.system(env.systemId) || this.system(env.systemId).projectId !== env.projectId || !activeStates.includes(env.state) || !Number.isFinite(env.expiresAt) || !Number.isInteger(env.generation) || env.generation < 1 || typeof env.artifact !== 'string' || !env.dataset || !Array.isArray(env.resources) || !env.verification || !verificationStates.includes(env.verification.status) || !Array.isArray(env.verification.scenarios) || !Array.isArray(env.history) || !Array.isArray(env.events)) return false;
          if (env._operation && (!['provisioning','rebuilding','resuming','refreshing','verifying','destroying'].includes(env._operation.kind) || !Number.isFinite(env._operation.startedAt) || !Number.isFinite(env._operation.duration) || env._operation.duration <= 0)) return false;
          map.set(env.id, clone(env));
        }
        this.time = saved.time;
        this.sequence = saved.sequence;
        this.eventSequence = Number.isInteger(saved.eventSequence) ? saved.eventSequence : 0;
        this.entries = map;
        for (const env of this.entries.values()) {
          if (env.artifactManifest) {
            const publication=this.builds?.publication?.(env.artifactManifest);
            if(env.artifactManifest.digest!==env.artifact || env.artifactManifest.systemId!==env.systemId || env.manifestDigest!==env.artifact || (this.builds && (!publication?.ok || !publication.manifest?.completeSystem))) {
              this.clearBuildProvenance(env,'The restored composition no longer matches its complete published build.');
              this.invalidate(env,'The restored build composition requires fresh provenance and verification.');
            }else if(publication?.ok){
              env.artifactManifest=clone(publication.manifest);env.buildVerification=clone(publication.manifest.verification);
            }
          }
          const receipt = env.verification;
          if (receipt.status === 'passed' && (receipt.generation !== env.generation || receipt.artifact !== env.artifact || receipt.datasetId !== env.dataset.id || !env.dataset.validated)) {
            this.invalidate(env, 'Restored receipt does not match the current artifact, dataset, and generation.');
          }
          if (env.verification.status === 'running' && env._operation?.kind !== 'verifying') this.invalidate(env, 'The active verification operation was not retained; a new run is required.');
          if (env.state === 'suspended' && env.verification.status === 'passed') this.invalidate(env, 'Suspension changes the available system; resume and reverify before acceptance.');
        }
        return true;
      } catch (_) { return false; }
    }

    event(env, type, title, detail, tone = 'blue') {
      env.events.unshift({id:'pevt-'+(++this.eventSequence),time:this.time,type,title,detail,tone});
      if (env.events.length > 100) env.events.length = 100;
    }

    artifact(systemId, generation, seed = 0) {
      let n = 2166136261;
      for (const c of systemId + ':' + generation + ':' + seed) n = Math.imul(n ^ c.charCodeAt(0), 16777619) >>> 0;
      return n.toString(16).padStart(8, '0');
    }

    dataset(system, id, policy = 'sanitized', generation = 1) {
      const source = system.dataset || {};
      const scope = contract(system);
      return {
        id:id+'-data-g'+generation,
        name:source.name || system.name+' shape',
        source:policy === 'synthetic' ? 'Schema + approved aggregate shape profile' : (source.source || 'Approved sanitized staging export'),
        policy:policy === 'synthetic' ? 'Shape-preserving synthetic data' : 'Deterministic masking + relational validation',
        mode:policy === 'synthetic' ? 'synthetic' : 'sanitized',
        rows:countOr(source.rows,scope.database ? 48000 : 0),
        objects:countOr(source.objects,scope.objects ? 640 : 0),
        generation,validated:false,
        sourceRevision:source.id || system.id+'-staging-41',
        credentials:'Preview-only credentials',
        checks:[scope.database?'Stable pseudonyms across related tables':'No relational datastore is declared',scope.database?'Foreign keys and tenant boundaries preserved':'No relational rows are materialized',scope.objects?'Object contents and metadata sanitized':'No object-store data is declared in this composition',scope.sandbox?'Outbound delivery limited to declared sandbox components':'Undeclared outbound egress blocked by preview policy'],
        materialization:'Isolated materialized copy; no native database branching assumed'
      };
    }

    resources(system, id) {
      const components = Array.isArray(system.components) && system.components.length ? system.components : [
        {id:'service',name:system.name+' service',kind:'service',provider:(system.adapters || ['Custom adapter'])[0]},
        {id:'data',name:system.name+' data',kind:'database',provider:'Isolated data adapter'},
        {id:'capture',name:'Outbound capture',kind:'boundary',provider:'Sandbox'}
      ];
      return components.map((component, i) => ({id:id+'-'+(component.id || i),componentId:component.id || String(i),name:component.name || 'Component '+(i+1),kind:component.kind || 'service',provider:component.provider || component.adapter || 'Custom adapter',adapter:component.adapter || component.provider || 'Custom adapter',status:'pending',isolated:true,resourceName:id+'-'+(component.id || i),ownership:'Preview lease',generation:1}));
    }

    emptyVerification(env, status = 'pending') {
      return {status,runId:null,generation:env.generation,artifact:env.artifact,datasetId:env.dataset.id,passed:0,failed:0,total:8,assertions:46,scenarios:[],startedAt:null,completedAt:null,reason:status === 'pending' ? 'Provisioning and data validation must complete before verification.' : 'A new verification run is required.'};
    }

    build(input, id, manifest = null) {
      const system = this.system(input.systemId);
      const env = {
        id,projectId:system.projectId,project:this.projectName(system.projectId),systemId:system.id,system:system.name,
        name:input.name,branch:input.branch,base:input.base,owner:input.owner || system.owner || 'You',
        createdAt:this.time,expiresAt:this.time+input.ttlHours*3600,ttlHours:input.ttlHours,
        generation:1,state:'provisioning',activity:'provisioning',progress:0,
        artifact:manifest?.digest || this.artifact(system.id,1,this.sequence),
        dataset:this.dataset(system,id,input.datasetPolicy),resources:this.resources(system,id),
        verification:null,history:[],events:[],
        costPerDay:Math.round((0.55+(system.components?.length || 3)*0.38)*100)/100,
        parentId:null,previewUrl:null,_candidate:'fixed',
        _operation:{kind:'provisioning',startedAt:this.time,duration:20},
        mode:'local_simulation'
      };
      env.verification = this.emptyVerification(env);
      this.event(env,'environment.created','Preview requested',input.branch+' branches '+input.base+' with isolated resources and '+input.datasetPolicy+' data.');
      this.event(env,'environment.provisioning','Provisioning isolated system','The demo is allocating scoped resources; production credentials are excluded.');
      return env;
    }

    seed() {
      const fixtures = [
        {id:'checkout-pr-148',systemId:'checkout',name:'PR #148 · Retry protection',branch:'fix/checkout-retries',owner:'Maya Chen',state:'verifying',elapsed:22,ttl:48},
        {id:'checkout-pr-152',systemId:'checkout',name:'PR #152 · Cart recovery',branch:'feat/cart-recovery',owner:'Maya Chen',state:'passed',ttl:24},
        {id:'fulfillment-pr-87',systemId:'fulfillment',name:'PR #87 · Reservation lease',branch:'fix/reservation-lease',owner:'Jordan Lee',state:'failed',ttl:24},
        {id:'identity-pr-231',systemId:'identity',name:'PR #231 · Session rotation',branch:'feat/session-rotation',owner:'Priya Shah',state:'passed',ttl:48},
        {id:'notifications-pr-64',systemId:'notifications',name:'PR #64 · Digest schedule',branch:'feat/digest-schedule',owner:'Alex Rivera',state:'suspended',ttl:72},
        {id:'search-pr-109',systemId:'search',name:'PR #109 · Ranking weights',branch:'feat/ranking-weights',owner:'Sam Patel',state:'passed',ttl:24,remaining:660},
        {id:'analytics-pr-42',systemId:'analytics',name:'PR #42 · Cohort windows',branch:'feat/cohort-windows',owner:'Jamie Wu',state:'provisioning',elapsed:7,ttl:24},
        {id:'checkout-pr-139',systemId:'checkout',name:'PR #139 · Tax rounding',branch:'fix/tax-rounding',owner:'Maya Chen',state:'destroyed',ttl:24}
      ];
      for (const fixture of fixtures) {
        if (!this.system(fixture.systemId)) continue;
        this.sequence++;
        const env = this.build({systemId:fixture.systemId,name:fixture.name,branch:fixture.branch,owner:fixture.owner,base:'staging',datasetPolicy:'sanitized',ttlHours:fixture.ttl}, fixture.id);
        env.createdAt = this.time-7200;
        env.events.forEach(event => event.time = env.createdAt);
        if (fixture.remaining) env.expiresAt=this.time+fixture.remaining;
        if (fixture.state === 'provisioning') {
          env._operation.startedAt=this.time-fixture.elapsed;
          this.advanceEnvironment(env);
        } else {
          env.state='ready'; env.activity=null; env.progress=100; env._operation=null;
          env.dataset.validated=true; env.resources.forEach(resource=>resource.status='ready');
          this.beginVerification(env,fixture.state==='failed'?'broken':'fixed');
          env._operation.startedAt=this.time-(fixture.state==='verifying'?fixture.elapsed:48);
          env.verification.startedAt=env._operation.startedAt;
          this.advanceEnvironment(env);
          if (fixture.state==='suspended') {
            this.invalidate(env,'The system was suspended; its prior receipt remains available.');
            env.state='suspended'; env.activity=null; env._operation=null;
            env.resources.forEach(resource=>resource.status='suspended');
            this.event(env,'environment.suspended','Preview suspended','Compute is suspended; isolated data and verification history are retained.','amber');
          } else if (fixture.state==='destroyed') {
            this.invalidate(env,'The preview was destroyed; prior verification is historical.');
            env.state='destroyed';env.activity=null;env._operation=null;
            env.resources.forEach(resource=>resource.status='deleted');
            env.destroyedAt=this.time-3600;
            this.event(env,'environment.destroyed','Preview destroyed','Preview-owned resources were removed. Test receipts and the resource manifest remain.','green');
          }
        }
        this.entries.set(env.id,env);
      }
      this.save();
    }

    validation(input) {
      if (!input || typeof input !== 'object') return 'Provide a preview configuration.';
      const system=this.system(input.systemId);
      if (!system) return 'Select a registered system.';
      if (input.projectId && input.projectId!==system.projectId) return 'The system must belong to the selected project.';
      if (!clean(input.name) || clean(input.name).length>80) return 'Name the preview using 1–80 characters.';
      if (!/^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,159}$/.test(clean(input.branch)) || /\.\.|\/\/|\/$/.test(input.branch)) return 'Provide a valid branch name, such as feat/new-checkout.';
      if (!['staging','beta'].includes(input.base)) return 'Choose staging or beta as the base environment.';
      if (!['sanitized','synthetic'].includes(input.datasetPolicy)) return 'Select an approved sanitized or synthetic dataset policy.';
      if (input.datasetPolicy==='sanitized' && /^synthetic-only(?:\/|$)/.test(system.dataset?.policy || '')) return 'This system only provides a synthetic data baseline. Choose synthetic data; no approved production-shaped source is connected.';
      if (!Number.isFinite(Number(input.ttlHours)) || Number(input.ttlHours)<1 || Number(input.ttlHours)>168) return 'Preview lifetime must be between 1 and 168 hours.';
      if (input.owner!=null && (!clean(input.owner) || clean(input.owner).length>80)) return 'The owner must contain 1–80 characters.';
      if ([...this.entries.values()].some(env=>env.systemId===system.id && env.state!=='destroyed' && env.name.toLowerCase()===clean(input.name).toLowerCase())) return 'An active preview with this name already exists in the system.';
      if ([...this.entries.values()].filter(env=>env.state!=='destroyed').length>=200) return 'This demo supports up to 200 active preview environments.';
      return null;
    }

    create(input) {
      const reason=this.validation(input);
      if (reason) return {ok:false,reason};
      const id=input.systemId+'-preview-'+(++this.sequence);
      const env=this.build({...input,name:clean(input.name),branch:clean(input.branch),owner:clean(input.owner)||this.system(input.systemId).owner,ttlHours:Number(input.ttlHours)},id);
      this.entries.set(id,env);this.save();
      return {ok:true,environment:this.get(id)};
    }

    createFromManifest(manifest, options = {}) {
      const builds=options.builds||this.builds;
      if(!builds||typeof builds.publication!=='function')return {ok:false,reason:'Build authority is required to validate this composition.'};
      let publication;
      try {publication=builds.publication(manifest);}catch(_){return {ok:false,reason:'The build composition could not be validated.'};}
      if(!publication?.ok||!publication.manifest)return {ok:false,reason:publication?.reason||'This composition has no matching successful published outputs.'};
      // Preview materialization needs published bytes, not a prior Verify pass.
      // Refresh copied receipt metadata from the build authority before displaying it.
      manifest=publication.manifest;
      const missingTargets=builds.targets(manifest.systemId).filter(target=>!manifest.artifacts.some(artifact=>artifact.targetId===target.id));
      if(missingTargets.length)return {ok:false,reason:'Build all system targets before creating a full-system preview. Missing: '+missingTargets.map(target=>target.name).join(', ')+'. No retained baseline is selected.'};
      const system=this.system(manifest.systemId);
      if(!system||system.projectId!==manifest.projectId||system.repo!==manifest.repository||system.root!==manifest.root)return {ok:false,reason:'The composition does not match the registered system and repository root.'};
      const input={systemId:system.id,projectId:system.projectId,name:options.name||system.name+' · '+manifest.buildId+' · '+(this.sequence+1),branch:manifest.ref,base:options.base||'staging',owner:system.owner,ttlHours:options.ttlHours??8,datasetPolicy:options.datasetMode||(/^synthetic-only(?:\/|$)/.test(system.dataset?.policy||'')?'synthetic':'sanitized')};
      const reason=this.validation(input);
      if(reason)return {ok:false,reason};
      const id=input.systemId+'-preview-'+(++this.sequence);
      const env=this.build({...input,name:clean(input.name),branch:clean(input.branch),ttlHours:Number(input.ttlHours)},id,manifest);
      env.artifact=manifest.digest;env.manifestDigest=manifest.digest;env.buildId=manifest.buildId;
      env.artifactManifest=clone(manifest);env.buildVerification=clone(manifest.verification);env.sourceRevision=manifest.revision;
      env._candidate=builds.get(manifest.buildId)?.scenario==='verification-failure'?'broken':'fixed';
      env.verification=this.emptyVerification(env);
      this.event(env,'build.composition-pinned','Existing build composition pinned',manifest.buildId+' supplies '+manifest.artifacts.length+' immutable outputs at '+manifest.digest+'. Preview provisioning and environment verification run independently.');
      this.entries.set(id,env);
      this.save();
      return {ok:true,environment:this.get(env.id)};
    }

    clearBuildProvenance(env,reason) {
      if(!env.buildId&&!env.artifactManifest)return;
      env.buildHistory=env.buildHistory||[];
      env.buildHistory.unshift({buildId:env.buildId,manifestDigest:env.manifestDigest,artifactManifest:clone(env.artifactManifest||null),sourceRevision:env.sourceRevision,detachedAt:this.time,reason});
      env.buildHistory=env.buildHistory.slice(0,20);
      env.buildId=null;env.manifestDigest=null;env.artifactManifest=null;env.buildVerification=null;env.sourceRevision=null;
      this.event(env,'build.composition-detached','Build composition retained as history',reason,'amber');
    }

    archiveVerification(env, reason) {
      if (!env.verification?.runId) return;
      if (!env.history.some(receipt=>receipt.runId===env.verification.runId)) {
        env.history.unshift({...clone(env.verification),archivedAt:this.time,archiveReason:reason});
        if (env.history.length>30) env.history.length=30;
      }
    }

    invalidate(env, reason) {
      this.archiveVerification(env,reason);
      env.verification={...clone(env.verification),status:'invalidated',reason};
      this.event(env,'verification.invalidated','Fresh verification required',reason,'amber');
    }

    scenarios(env) {
      const system=this.system(env.systemId);
      const scope=contract(system);
      const titles=scenarioNames[env.systemId] || [system.journey || 'Complete the critical system journey','Retry a committed write without a second effect','Recover asynchronous work without a second effect'];
      const delivery = scope.queue
        ? {name:titles[2],evidence:'A redelivered work item produces one durable outcome and one receipt.'}
        : scope.worker
          ? {name:'Replay declared worker processing without a second effect',evidence:'Replaying the declared worker processing produces one durable outcome; no queue delivery is claimed.'}
          : {name:'Verify retries at the synchronous service boundary',evidence:'No queue or background worker is declared. The synchronous request replay produces one acknowledged outcome.'};
      const bindings = scope.objects
        ? {name:scope.sandbox?'Verify object ownership and sandbox delivery':'Verify object ownership and restricted egress',evidence:'Objects stay within the preview namespace; '+(scope.sandbox?'outbound requests terminate only at declared sandbox components.':'undeclared outbound requests are blocked by preview policy.')}
        : {name:scope.sandbox?'Verify scoped bindings and sandbox delivery':'Verify scoped bindings and restricted egress',evidence:'No object store is declared. Only this preview’s dependency bindings resolve; '+(scope.sandbox?'outbound requests terminate at the declared sandbox.':'undeclared outbound requests are blocked by preview policy.')};
      return [
        {id:'topology',name:'Resolve every isolated dependency',start:0,end:7,evidence:'All '+env.resources.length+' components resolve inside this preview lease.'},
        {id:'journey',name:titles[0],start:7,end:21,evidence:'The user journey crosses the deployed services and the isolated datastore.'},
        {id:'retry',name:titles[1],start:13,end:31,evidence:'One committed effect remains after an injected lost response and client retry.'},
        {id:'redelivery',name:delivery.name,start:20,end:36,evidence:delivery.evidence},
        {id:'data',name:'Validate production-shaped data and relationships',start:7,end:25,evidence:'Stable pseudonyms, foreign keys, distribution checks, and zero production credentials.'},
        {id:'objects',name:bindings.name,start:27,end:38,evidence:bindings.evidence},
        {id:'tenants',name:'Reject cross-tenant and cross-preview access',start:31,end:43,evidence:'Requests from the adjacent tenant and preview are denied by the isolated bindings.'},
        {id:'recovery',name:'Rehearse compatible recovery with completed writes',start:38,end:48,evidence:'The prior application revision reads completed writes without replaying side effects.'}
      ].map(scenario=>({...scenario,status:'pending',progress:0,evidence:'Awaiting execution.',expectedEvidence:scenario.evidence}));
    }

    beginVerification(env, candidate = env._candidate) {
      this.archiveVerification(env,'A new verification run superseded this receipt.');
      env._candidate=candidate;
      const runId='verify-'+env.id+'-'+(++this.sequence);
      env.verification={status:'running',runId,generation:env.generation,artifact:env.artifact,datasetId:env.dataset.id,passed:0,failed:0,total:8,assertions:46,scenarios:this.scenarios(env),startedAt:this.time,completedAt:null,reason:'Verifying the pinned artifact and data generation across the full system.'};
      env.state='ready';env.activity='verifying';env.progress=0;
      env._operation={kind:'verifying',startedAt:this.time,duration:48};
      this.event(env,'verification.started','Full-system verification started',runId+' pins artifact '+env.artifact+' and data '+env.dataset.id+'.');
    }

    startProvisioning(env, kind, duration) {
      env.state='provisioning';env.activity=kind==='refreshing'?'rebuilding':kind;env.progress=0;
      env._operation={kind,startedAt:this.time,duration};
      env.resources.forEach(resource=>{resource.status='pending';resource.generation=env.generation;});
      env.dataset.validated=false;
    }

    startDestroy(env, reason) {
      this.invalidate(env,reason+' Prior receipts are retained as history.');
      env.state='destroying';env.activity=null;env.progress=0;
      env._operation={kind:'destroying',startedAt:this.time,duration:8};
      env.resources.forEach(resource=>resource.status='deleting');
      this.event(env,'environment.destroying','Removing preview resources',reason+' Only resources owned by this preview lease are in scope.','amber');
    }

    advanceEnvironment(env) {
      const operation=env._operation;
      if (!operation) return;
      const elapsed=Math.max(0,this.time-operation.startedAt);
      env.progress=Math.min(100,Math.round(elapsed/operation.duration*100));
      if (operation.kind==='destroying') {
        env.resources.forEach((resource,i)=>{if(elapsed>=(i+1)/env.resources.length*operation.duration)resource.status='deleted';});
        if(elapsed>=operation.duration){env.state='destroyed';env.activity=null;env._operation=null;env.destroyedAt=this.time;env.resources.forEach(resource=>resource.status='deleted');this.event(env,'environment.destroyed','Preview resources removed','Isolated services, data copies, and preview bindings were removed. Verification receipts and the resource manifest remain.','green');}
        return;
      }
      if(operation.kind==='verifying') {
        const receipt=env.verification;
        for(const scenario of receipt.scenarios){
          const old=scenario.status;
          scenario.progress=elapsed<scenario.start?0:Math.min(100,Math.round((elapsed-scenario.start)/(scenario.end-scenario.start)*100));
          scenario.status=elapsed<scenario.start?'pending':elapsed<scenario.end?'running':env._candidate==='broken'&&['retry','redelivery'].includes(scenario.id)?'failed':'passed';
          scenario.evidence=scenario.status==='passed'?scenario.expectedEvidence:scenario.status==='failed'?'Observed two durable effects for the same operation key. Expected exactly one.':scenario.status==='running'?'Running against the isolated deployed components…':'Awaiting dependencies.';
          if(old!==scenario.status && ['passed','failed'].includes(scenario.status))this.event(env,'scenario.'+scenario.status,scenario.name,scenario.evidence,scenario.status==='failed'?'red':'green');
        }
        receipt.passed=receipt.scenarios.filter(s=>s.status==='passed').length;
        receipt.failed=receipt.scenarios.filter(s=>s.status==='failed').length;
        if(elapsed>=operation.duration){receipt.status=receipt.failed?'failed':'passed';receipt.completedAt=this.time;receipt.reason=receipt.failed?'The preview remains available for diagnosis. Failed evidence blocks acceptance.':'All required scenarios passed for this exact artifact, data copy, and generation.';env.activity=null;env._operation=null;this.event(env,'verification.'+receipt.status,receipt.failed?'Verification failed':'Full-system verification passed',receipt.passed+'/'+receipt.total+' scenarios; '+receipt.assertions+' assertions. '+receipt.reason,receipt.failed?'red':'green');}
        return;
      }
      env.resources.forEach((resource,i)=>{resource.status=elapsed>=(i+1)/env.resources.length*operation.duration?'ready':elapsed>i/env.resources.length*operation.duration?'provisioning':'pending';});
      env.dataset.validated=elapsed>=operation.duration*.65;
      if(elapsed>=operation.duration){
        env.state='ready';env.activity=null;env.progress=100;env._operation=null;env.dataset.validated=true;
        env.resources.forEach(resource=>resource.status='ready');
        this.event(env,'environment.ready','Isolated system is ready',env.resources.length+' scoped resources and the approved dataset passed provisioning checks.','green');
        this.beginVerification(env,env._candidate);
      }
    }

    tick(seconds = 1) {
      if(!Number.isFinite(seconds)||seconds<0||seconds>604800)throw new Error('tick requires finite seconds between zero and seven days.');
      let remaining=seconds;
      // Advance at lifecycle boundaries so a large tick preserves event order and verifies only after provisioning.
      while(remaining>0){
        let step=remaining;
        for(const env of this.entries.values()){
          if(!['destroyed','destroying'].includes(env.state))step=Math.min(step,Math.max(0,env.expiresAt-this.time));
          if(env._operation)step=Math.min(step,Math.max(0,env._operation.startedAt+env._operation.duration-this.time));
        }
        if(step===0)step=Math.min(remaining,.001);
        this.time+=step;remaining=Math.max(0,remaining-step);
        for(const env of this.entries.values()){
          if(!['destroyed','destroying'].includes(env.state)&&this.time>=env.expiresAt)this.startDestroy(env,'The preview lifetime expired.');
          this.advanceEnvironment(env);
        }
      }
      this.save();
      return this.list();
    }

    capabilities(env) {
      const idle=env.state==='ready'&&!env.activity;
      const live=!['destroying','destroyed'].includes(env.state);
      return {canSuspend:env.state==='ready',canResume:env.state==='suspended',canRebuild:idle,canVerify:idle,canDestroy:live,canExtend:live,canFork:(idle||env.state==='suspended')&&env.dataset.validated,canRefreshData:idle};
    }

    snapshot(env) {
      const value=clone(env);
      delete value._candidate;delete value._operation;
      value.capabilities=this.capabilities(env);
      value.remainingSeconds=Math.max(0,Math.floor(env.expiresAt-this.time));
      value.readyResources=env.resources.filter(resource=>resource.status==='ready').length;
      value.resourceCount=env.resources.length;
      value.operation=env._operation?{kind:env._operation.kind,elapsed:Math.max(0,this.time-env._operation.startedAt),duration:env._operation.duration,progress:env.progress}:null;
      value.costPerDay=env.state==='destroyed'?0:env.state==='suspended'?Math.round(env.costPerDay*.18*100)/100:env.costPerDay;
      value.time=this.time;value.persistence=this.storageAvailable?'browser_local':'memory_only';
      return value;
    }

    get(id) {
      const env=this.entries.get(id);
      return env?this.snapshot(env):null;
    }

    list(filters = {}) {
      return [...this.entries.values()].filter(env=>(!filters.projectId||filters.projectId==='all'||env.projectId===filters.projectId)&&(!filters.systemId||filters.systemId==='all'||env.systemId===filters.systemId)&&(filters.includeArchived!==false||env.state!=='destroyed')).map(env=>this.snapshot(env));
    }

    summary(filters = {}) {
      const values=this.list(filters),active=values.filter(env=>!['destroyed','destroying'].includes(env.state));
      return {total:values.length,active:active.length,ready:active.filter(env=>env.state==='ready').length,verifying:active.filter(env=>env.activity==='verifying').length,failed:active.filter(env=>env.verification.status==='failed').length,suspended:active.filter(env=>env.state==='suspended').length,expiring:active.filter(env=>env.remainingSeconds<=3600).length,archived:values.filter(env=>env.state==='destroyed').length,provisioning:active.filter(env=>env.state==='provisioning').length,costPerDay:Math.round(values.reduce((sum,env)=>sum+env.costPerDay,0)*100)/100,time:this.time};
    }

    command(id, action, payload = {}) {
      const env=this.entries.get(id);
      if(!env)return {ok:false,reason:'Preview environment not found.'};
      if(!payload||typeof payload!=='object')return {ok:false,reason:'Provide an action payload.'};
      const caps=this.capabilities(env),guards={suspend:'canSuspend',resume:'canResume',rebuild:'canRebuild',verify:'canVerify',extend:'canExtend',fork:'canFork',destroy:'canDestroy','refresh-data':'canRefreshData'};
      if(!guards[action])return {ok:false,reason:'Unsupported preview action.'};
      if(!caps[guards[action]])return {ok:false,reason:'This action is unavailable while the preview is '+env.state+(env.activity?' / '+env.activity:'')+'.'};
      if(action==='destroy'&&payload.confirmed!==true)return {ok:false,reason:'Review the preview-owned resources and confirm destruction.'};
      if(action==='extend'&&(!Number.isFinite(Number(payload.hours))||Number(payload.hours)<1||Number(payload.hours)>168||env.expiresAt-this.time+Number(payload.hours)*3600>168*3600))return {ok:false,reason:'Extend by 1–168 hours, keeping the remaining lifetime within seven days.'};
      if(action==='verify'&&payload.candidate!=null&&!['fixed','broken'].includes(payload.candidate))return {ok:false,reason:'Choose the fixed or broken candidate simulation.'};
      if(action==='fork'){
        const input={projectId:env.projectId,systemId:env.systemId,name:payload.name||env.name+' · fork '+(this.sequence+1),branch:payload.branch||env.branch,base:env.base,datasetPolicy:env.dataset.mode,owner:payload.owner||env.owner,ttlHours:payload.ttlHours||24};
        const result=this.create(input);
        if(!result.ok)return result;
        const fork=this.entries.get(result.environment.id);
        fork.parentId=env.id;fork.artifact=env.artifact;fork._candidate=env._candidate;
        for(const key of ['buildId','manifestDigest','artifactManifest','buildVerification','sourceRevision'])if(env[key]!=null)fork[key]=clone(env[key]);
        fork.dataset={...clone(env.dataset),id:fork.id+'-data-g1',generation:1,validated:false,parentDatasetId:env.dataset.id};
        fork.verification=this.emptyVerification(fork);
        this.event(fork,'environment.forked','Preview forked','Pinned artifact '+env.artifact+' and approved dataset lineage '+env.dataset.id+'. A new isolated data copy and verification run are required.');
        this.event(env,'environment.fork-created','Child preview requested',fork.name+' starts an independent lease, resource namespace, and verification history.');
        this.save();return {ok:true,environment:this.get(fork.id)};
      }
      if(action==='suspend'){
        this.invalidate(env,'Suspending changes system availability; the retained receipt is historical.');
        env.state='suspended';env.activity=null;env._operation=null;env.progress=100;
        env.resources.forEach(resource=>resource.status='suspended');
        this.event(env,'environment.suspended','Preview suspended','Compute is suspended. Isolated data, expiry, and verification history are retained.','amber');
      }else if(action==='resume'){
        this.invalidate(env,'Resume starts a new availability generation and requires fresh evidence.');
        env.generation++;
        this.startProvisioning(env,'resuming',12);
        this.event(env,'environment.resuming','Resuming isolated system','The same artifact and approved data are reattached; verification restarts after readiness.');
      }else if(action==='rebuild'){
        this.invalidate(env,'A new artifact generation invalidates the previous verification receipt.');
        this.clearBuildProvenance(env,'A local preview rebuild created different output. The earlier build manifest cannot describe this generation.');
        env.generation++;env.artifact=this.artifact(env.systemId,env.generation,++this.sequence);
        env._candidate='fixed';
        this.startProvisioning(env,'rebuilding',18);
        this.event(env,'environment.rebuilding','Rebuilding preview','Generation '+env.generation+' pins artifact '+env.artifact+'. The existing approved isolated data copy is retained.');
      }else if(action==='refresh-data'){
        this.invalidate(env,'A new data generation invalidates the previous verification receipt.');
        const previous=env.dataset.id;
        env.generation++;
        env.dataset=this.dataset(this.system(env.systemId),env.id,env.dataset.mode,env.dataset.generation+1);
        env.dataset.parentDatasetId=previous;
        this.startProvisioning(env,'refreshing',22);
        this.event(env,'data.refreshing','Refreshing approved data copy','Materializing a new sanitized generation. The current artifact remains pinned; the old test receipt is retained.');
      }else if(action==='verify'){
        // A candidate change represents a different artifact and never rewrites an existing receipt.
        if(payload.candidate&&payload.candidate!==env._candidate){this.invalidate(env,'The candidate artifact changed before verification.');this.clearBuildProvenance(env,'The rehearsal selected a different candidate artifact. The previous build composition remains historical.');env.generation++;env.artifact=this.artifact(env.systemId,env.generation,++this.sequence);env.resources.forEach(resource=>resource.generation=env.generation);}
        this.beginVerification(env,payload.candidate||env._candidate);
      }else if(action==='extend'){
        env.expiresAt+=Number(payload.hours)*3600;
        env.ttlHours=Math.round((env.expiresAt-env.createdAt)/3600*100)/100;
        this.event(env,'environment.extended','Preview lifetime extended','Added '+Number(payload.hours)+' hours to this preview lease.');
      }else if(action==='destroy')this.startDestroy(env,'Destruction was requested by the operator.');
      this.save();return {ok:true,environment:this.get(id)};
    }
  }
  BranchlinePreviewStore.STORAGE_KEY=STORAGE_KEY;
  return BranchlinePreviewStore;
});
