(function (root, factory) {
  'use strict';
  const Simulation = typeof module === 'object' && module.exports
    ? require('./live-simulation.js') : root.BranchlineSimulation;
  const Catalog = typeof module === 'object' && module.exports
    ? require('./workspace-catalog.js') : root.BranchlineWorkspaceCatalog;
  const Store = factory(Simulation, Catalog);
  root.BranchlineReleaseStore = Store;
  if (typeof module === 'object' && module.exports) module.exports = Store;
})(typeof window === 'undefined' ? globalThis : window, function (Simulation, Catalog) {
  'use strict';
  const clone = value => JSON.parse(JSON.stringify(value));
  const round = value => Math.round(value * 100) / 100;
  const nextTarget = target => target < 25 ? 25 : target < 50 ? 50 : target < 100 ? 100 : null;
  const STORAGE_KEY = 'branchline-manifest-releases-v1';
  const definitions = [
    {id:'errors', key:'errorRate', name:'Request errors', unit:'%', digits:2, limit:.5, comparator:'max', source:'Ingress counters · simulated', query:'commerce/http-errors/v7', populationLabel:'Eligible API requests'},
    {id:'latency', key:'latencyP95', name:'p95 latency', unit:'ms', digits:0, limit:350, comparator:'max', source:'Duration histogram · simulated', query:'commerce/request-duration/v3', populationLabel:'Request-duration samples'},
    {id:'checkout', key:'checkoutSuccess', name:'Checkout completion', unit:'%', digits:2, limit:98, comparator:'min', source:'Outcome ledger · simulated', query:'commerce/matured-checkouts/v5', populationLabel:'Eligible matured checkout attempts'},
    {id:'queue', key:'queueAge', name:'Oldest pending work', unit:'s', digits:1, limit:30, comparator:'max', source:'Queue observer · simulated', query:'commerce/oldest-pending/v4', populationLabel:'Pending eligible jobs'}
  ];
  const releases = {
    production:{systemId:'checkout',environment:'production',releaseId:'2026.12.06.3',branch:'main',changeTitle:'Checkout retry protection',owner:'Maya Chen',ownerInitials:'MC',seed:'observing',readOnly:false},
    beta:{systemId:'checkout',environment:'beta',releaseId:'2026.12.06.4',branch:'release/receipt-pipeline',changeTitle:'Receipt pipeline update',owner:'Jordan Lee',ownerInitials:'JL',seed:'stale',readOnly:false,artifact:'d7e29b1'},
    staging:{systemId:'checkout',environment:'staging',releaseId:'2026.12.06.2',branch:'release/checkout',changeTitle:'Checkout compatibility',owner:'Priya Shah',ownerInitials:'PS',seed:'stable',readOnly:true,artifact:'2b1c07a'},
    'fulfillment-production':{systemId:'fulfillment',environment:'production',releaseId:'2026.12.06.8',branch:'release/reservation-retry',changeTitle:'Reservation retry handling',seed:'failed',readOnly:false},
    'identity-production':{systemId:'identity',environment:'production',releaseId:'2026.12.06.12',branch:'release/session-rotation',changeTitle:'Session token rotation',seed:'observing50',readOnly:false},
    'notifications-beta':{systemId:'notifications',environment:'beta',releaseId:'2026.12.06.6',branch:'release/batch-delivery',changeTitle:'Batch delivery pipeline',seed:'low',readOnly:false},
    'search-production':{systemId:'search',environment:'production',releaseId:'2026.12.06.9',branch:'release/query-ranking',changeTitle:'Query ranking update',seed:'held',readOnly:false},
    'analytics-staging':{systemId:'analytics',environment:'staging',releaseId:'2026.12.06.5',branch:'release/window-aggregation',changeTitle:'Windowed event aggregation',seed:'stable',readOnly:true}
  };
  const projectedText = (text,meta) => String(text).replace(/Checkout success/g,meta.journey).replace(/schema v18/g,'schema '+meta.schema).replace(/run-2816/g,meta.systemId === 'checkout' ? 'run-2816' : meta.systemId+'-admission-17');


  class BranchlineReleaseStore {
    constructor(options = {}) {
      if (!Simulation || !Catalog) throw new Error('Load live-simulation.js and workspace-catalog.js before release-store.js.');
      this.workspace = options.catalog || new Catalog();
      this.storage = options.storage || null;
      this.builds = options.builds || null;
      this.storageAvailable = Boolean(this.storage);
      this.restoring = true;
      this.entries = {};
      this.metadata = {};
      for (const [id,release] of Object.entries(releases)) {
        const system = this.workspace.system(release.systemId);
        if (!system) continue;
        const project = this.workspace.project(system.projectId);
        this.metadata[id] = {...clone(system),...clone(release),system:system.name,projectId:project.id,project:project.name,providerSummary:system.adapters.join(' · ')};
        this.reset(id);
      }
      this.restoreManifestReleases(this.builds);
      this.restoring = false;
    }

    entry(id) {
      if (!this.entries[id]) throw new Error('Unknown deployment: ' + id);
      return this.entries[id];
    }

    reset(id) {
      const meta = this.metadata[id];
      if (!meta) throw new Error('Unknown deployment: ' + id);
      const sim = new Simulation();
      sim.rollout.id = meta.releaseId;
      sim.rollout.greenArtifact = meta.artifact;
      sim.rollout.blueArtifact = meta.blueArtifact;
      sim.rollout.schema = meta.schema + ' · compatible expansion';
      sim.rollout.admissionEvidence = meta.verificationReceipt?.id || (meta.systemId === 'checkout' ? 'run-2816' : meta.systemId + '-admission-17');
      if (meta.seed === 'build') {
        // Build acceptance admits the candidate, never a rollout observation window.
        sim.rollout.state = 'shifting';
        sim.rollout.observed = 0;
        sim.rollout.shiftFrom = 0;
        sim.rollout.shiftStartedAt = 0;
        sim.rollout.stageStartedAt = 0;
        sim.rollout.window = {...sim.rollout.window,elapsed:0,requests:0,tenants:0};
        sim.rollout.gate = {status:'converging',reasons:['Observed allocation has not converged to the target']};
        sim.metrics = sim.calculateRolloutMetrics();
        sim.series = [sim.seriesPoint(0)];
        sim.events = [];
        sim.emit('rollout','release.admitted','Verified composition admitted',meta.verificationReceipt.id+' pins '+meta.manifestDigest+'. The 10% exposure still requires fresh environment observations.','blue');
      } else if (meta.seed === 'stable') {
        sim.advance(40);
        for (const target of [25, 50, 100]) {
          sim.command('advance-rollout', {target});
          sim.advance(75);
        }
      } else if (['observing','observing50','held','failed'].includes(meta.seed)) {
        sim.advance(40);
        sim.command('advance-rollout');
        if (meta.seed === 'observing50') {
          sim.advance(75);
          sim.command('advance-rollout');
          sim.advance(25);
        } else sim.advance(24);
        if (meta.seed === 'held') sim.command('pause-rollout');
        if (meta.seed === 'failed') {
          sim.command('inject-regression');
          sim.advance(8);
        }
      } else sim.advance(14);
      this.entries[id] = {sim,meta:clone(meta),sourceMode:'live',frozen:null,sourceChangedAt:sim.time,historicalFailure:null};
      if (meta.seed === 'stale') this.setSourceMode(id,'stale');
      if (meta.seed === 'low') this.setSourceMode(id,'low');
      this.save();
      return this.get(id);
    }

    createFromManifest(manifest, options = {}) {
      const builds = options.builds || this.builds;
      if (!builds || typeof builds.admission !== 'function') return {ok:false,reason:'Build authority is required to validate this composition.'};
      let admission;
      try { admission = builds.admission(manifest); }
      catch (_) { return {ok:false,reason:'The build composition could not be validated.'}; }
      if (!admission?.ok) return {ok:false,reason:admission?.reason || 'This composition has no matching passing Verify receipt.'};
      const environment = options.environment || manifest.environment || 'staging';
      if (!['staging','beta','production'].includes(environment)) return {ok:false,reason:'Choose staging, beta, or production.'};
      const system = this.workspace.system(manifest.systemId);
      if (!system || system.projectId !== manifest.projectId || system.repo !== manifest.repository || system.root !== manifest.root) return {ok:false,reason:'The composition does not match the registered system and repository root.'};
      const duplicate = Object.keys(this.metadata).find(id => this.metadata[id].manifestDigest === manifest.digest && this.metadata[id].environment === environment && this.metadata[id].systemId === system.id);
      if (duplicate) return {ok:true,release:this.get(duplicate),reused:true};
      if (Object.values(this.metadata).filter(meta => meta.seed === 'build').length >= 100) return {ok:false,reason:'This demo supports up to 100 build-backed releases.'};
      const project = this.workspace.project(system.projectId);
      const suffix = String(manifest.digest).replace(/[^a-zA-Z0-9]/g,'').slice(-16);
      const id = 'release-'+system.id+'-'+environment+'-'+suffix;
      if (this.metadata[id]) return {ok:false,reason:'This release identity conflicts with an existing composition.'};
      const baseline = this.catalog({systemId:system.id}).find(record => record.meta.environment === environment && record.decision.verdict === 'pass' && record.snapshot.rollout.observed === 100);
      this.metadata[id] = {...clone(system),id,systemId:system.id,system:system.name,projectId:project.id,project:project.name,environment,
        releaseId:id,branch:manifest.ref,changeTitle:system.name+' · '+manifest.revision.slice(0,8),seed:'build',readOnly:false,
        artifact:manifest.digest,blueArtifact:baseline?.snapshot.rollout.greenArtifact || system.blueArtifact,
        buildId:manifest.buildId,manifestDigest:manifest.digest,artifactManifest:{...clone(manifest),environment},verificationReceipt:clone(manifest.verification),
        sourceRevision:manifest.revision,providerSummary:system.adapters.join(' · '),
        provenance:{repository:manifest.repository,root:manifest.root,revision:manifest.revision,buildId:manifest.buildId,manifestDigest:manifest.digest,mode:'local_simulation'}};
      this.reset(id);
      this.save();
      return {ok:true,release:this.get(id),reused:false};
    }

    save() {
      if (!this.storage || this.restoring) return;
      const entries = Object.entries(this.entries).filter(([,entry])=>entry.meta.seed==='build').map(([id,entry])=>({id,manifest:entry.meta.artifactManifest,environment:entry.meta.environment,blueArtifact:entry.meta.blueArtifact,sim:entry.sim,sourceMode:entry.sourceMode,frozen:entry.frozen,sourceChangedAt:entry.sourceChangedAt,historicalFailure:entry.historicalFailure}));
      try { this.storage.setItem(STORAGE_KEY,JSON.stringify({schema:1,entries}));this.storageAvailable=true; }
      catch (_) { this.storageAvailable=false; }
    }

    restoreManifestReleases(builds = this.builds) {
      if (!this.storage || !builds) return 0;
      const wasRestoring = this.restoring;this.restoring=true;
      let restored = 0;
      try {
        const saved = JSON.parse(this.storage.getItem(STORAGE_KEY)||'null');
        if (!saved || saved.schema!==1 || !Array.isArray(saved.entries) || saved.entries.length>100) return 0;
        for (const item of saved.entries) {
          const result = this.createFromManifest(item?.manifest,{builds,environment:item?.environment});
          if (!result.ok) continue;
          const entry = this.entries[result.release.id], state = item.sim;
          // Only restore recognized engine fields; a corrupt snapshot starts safely at admission.
          if (state && Number.isFinite(state.time) && state.time>=0 && Number.isFinite(state.fraction) && state.fraction>=0 && state.fraction<1 && state.rollout?.greenArtifact===entry.meta.manifestDigest && state.rollout?.admissionEvidence===entry.meta.verificationReceipt.id && ['observing','gate-ready','shifting','stable','paused','degraded','recovering','recovered'].includes(state.rollout.state) && [0,10,25,50,100].includes(state.rollout.desired) && Number.isFinite(state.rollout.observed) && state.rollout.observed>=0 && state.rollout.observed<=100 && state.rollout.window && state.rollout.gate && state.metrics && Array.isArray(state.events) && Array.isArray(state.series) && state.preview && Array.isArray(state.traces) && Array.isArray(state.history)) {
            const previous = clone(entry.sim);
            try {
              for (const key of Object.keys(entry.sim)) if (Object.hasOwn(state,key)) entry.sim[key]=clone(state[key]);
              if (typeof item.blueArtifact==='string') {entry.meta.blueArtifact=item.blueArtifact;this.metadata[result.release.id].blueArtifact=item.blueArtifact;}
              entry.sourceMode=['live','stale','low'].includes(item.sourceMode)?item.sourceMode:'live';
              entry.frozen=entry.sourceMode==='stale'&&item.frozen?.metrics&&Array.isArray(item.frozen?.series)&&item.frozen?.window?clone(item.frozen):null;
              if(entry.sourceMode==='stale'&&!entry.frozen)entry.sourceMode='live';
              entry.sourceChangedAt=Number.isFinite(item.sourceChangedAt)?item.sourceChangedAt:state.time;
              entry.historicalFailure=item.historicalFailure&&Array.isArray(item.historicalFailure.reasons)?clone(item.historicalFailure):null;
              this.get(result.release.id);
            } catch (_) {Object.assign(entry.sim,previous);entry.sourceMode='live';entry.frozen=null;entry.historicalFailure=null;}
          }
          restored++;
        }
      } catch (_) { /* Invalid browser-local state is ignored. */ }
      finally {this.restoring=wasRestoring;}
      return restored;
    }

    rememberFailure(entry, snapshot) {
      if (entry.sourceMode !== 'live' || snapshot.rollout.gate.status !== 'failed' || entry.historicalFailure) return;
      entry.historicalFailure = {
        at:snapshot.time,
        reasons:snapshot.rollout.gate.reasons.map(reason => projectedText(reason,entry.meta)),
        metrics:clone(snapshot.rollout.metrics.green),
        target:snapshot.rollout.desired,
        releaseId:entry.meta.releaseId
      };
    }

    setSourceMode(id, mode) {
      const entry = this.entry(id);
      if (!['live', 'stale', 'low'].includes(mode)) throw new Error('Unsupported evidence source mode: ' + mode);
      if (entry.sourceMode === mode) return this.get(id);
      const snapshot = entry.sim.snapshot();
      this.rememberFailure(entry, snapshot);
      entry.sourceMode = mode;
      entry.sourceChangedAt = snapshot.time;
      entry.frozen = mode === 'live' ? null : {
        metrics:clone(snapshot.rollout.metrics), series:clone(snapshot.rollout.series), window:clone(snapshot.rollout.window)
      };
      entry.sim.emit('rollout', 'evidence.' + mode,
        mode === 'live' ? 'Evidence source restored' : mode === 'stale' ? 'Metric source delayed' : 'Low-traffic evidence scenario',
        mode === 'live' ? 'Current observations are available. Expansion still requires stage qualification.' : mode === 'stale' ? 'Simulated metric delivery is 95 seconds behind. Routing observations remain current.' : 'Only 180 eligible requests and 6 tenants are observed in this illustrative coverage scenario.',
        mode === 'live' ? 'blue' : 'amber');
      this.save();
      return this.get(id);
    }

    tick(seconds = 1) {
      if (!Number.isFinite(seconds) || seconds < 0) throw new Error('tick requires nonnegative finite seconds');
      for (const entry of Object.values(this.entries)) {
        const snapshot = entry.sim.advance(seconds);
        this.rememberFailure(entry, snapshot);
      }
      this.save();
      return this.catalog();
    }

    makeChecks(entry, snapshot) {
      const r = snapshot.rollout;
      const recovering = ['recovering', 'recovered'].includes(r.state);
      const cohort = recovering ? 'blue' : 'green';
      const candidate = r.metrics[cohort], control = r.metrics[recovering ? 'green' : 'blue'];
      const requests = recovering
        ? Math.max(0, Math.floor(r.series.filter(point => point.time > r.recoveryStartedAt).reduce((total, point) => total + (point.blue.available ? point.blue.rps : 0), 0)))
        : Math.max(0, r.window.requests);
      // The prototype supplies explicit, separate illustrative populations, not real telemetry.
      const matured = Math.max(0, Math.floor(requests * .16));
      const pendingJobs = Math.max(0, Math.round(candidate.queueAge * candidate.rps * .025));
      const successful = Math.round(matured * candidate.checkoutSuccess / 100);
      return definitions.map(baseDefinition => {
        const def = {...baseDefinition,query:baseDefinition.query.replace(/^commerce\//,entry.meta.systemId+'/')};
        if (def.id === 'checkout') {
          def.name = entry.meta.journey;
          def.populationLabel = entry.meta.journeyPopulation;
          def.query = entry.meta.systemId + '/matured-outcomes/v5';
        }
        const sampleCount = def.id === 'checkout' ? matured : def.id === 'queue' ? pendingJobs : requests;
        const value = def.id === 'checkout' && matured ? round(successful / matured * 100) : candidate[def.key];
        const failed = def.comparator === 'max' ? value > def.limit : value < def.limit;
        let status = entry.sourceMode !== 'live' || !candidate.available ? 'unknown' : (sampleCount === 0 && def.id !== 'queue') || (def.id === 'checkout' && sampleCount < 50) ? 'pending' : failed ? 'fail' : 'pass';
        if (r.state === 'shifting' && status === 'pass') status = 'pending';
        const reason = entry.sourceMode === 'stale' ? 'Last received metric evidence is delayed; no current pass can be established.'
          : entry.sourceMode === 'low' ? 'Coverage is below the required population; expansion is held.'
          : !candidate.available ? 'This cohort has no observed serving traffic.'
          : status === 'pending' ? 'A new stage is still collecting attributable evidence.'
          : failed ? 'The observed value exceeds the release policy.' : 'Within the configured threshold; overall qualification also requires stage coverage.';
        return {...def, value, baseline:control.available ? control[def.key] : null, status, reason, sampleCount, cohort,
          ...(def.id === 'checkout' ? {successCount:successful} : {})};
      });
    }

    decision(entry, snapshot, checks) {
      const r = snapshot.rollout, readOnly = entry.meta.readOnly;
      const sourceValid = entry.sourceMode === 'live';
      const inRecovery = ['recovering','recovered'].includes(r.state);
      const verified = r.state === 'recovered' && sourceValid;
      const knownFailure = !inRecovery && (r.gate.status === 'failed' && sourceValid || Boolean(entry.historicalFailure));
      const qualified = sourceValid && r.gate.status === 'passed' && checks.every(check => check.status === 'pass');
      const verdict = knownFailure ? 'fail' : !sourceValid ? 'inconclusive' : verified || qualified ? 'pass' : 'pending';
      let title = 'Collecting evidence', reason = 'Current values are within policy. This stage still needs its observation window and coverage.', tone = 'blue';
      if (knownFailure) { title = 'Expansion held'; reason = entry.historicalFailure?.reasons[0] || r.gate.reasons[0]; tone = 'red'; }
      else if (!sourceValid) {
        title = inRecovery ? 'Recovery awaiting evidence' : entry.sourceMode === 'stale' ? 'Health unverified' : 'Waiting for traffic';
        reason = entry.sourceMode === 'stale'
          ? (inRecovery ? 'Required metric evidence is delayed. Routing remains observable; recovery is unverified.' : 'Required metric evidence is delayed. Routing remains observable; advancement is held.')
          : (inRecovery ? 'The observed recovery population is too small. Verification remains pending.' : 'The observed population is too small to qualify this stage. Advancement is held.');
        tone = 'amber';
      } else if (verified) { title = 'Blue recovery verified'; reason = 'Routing, background ownership and application health are observed.' + (entry.historicalFailure ? ' The original failed release remains in history.' : ' The operator-requested recovery is complete.'); tone = 'green'; }
      else if (r.state === 'recovering') { title = 'Restoring Blue'; reason = 'The command was accepted. Completion waits for routing, ownership and application health.'; tone = 'blue'; }
      else if (r.state === 'paused') { title = 'Expansion held'; reason = 'Held by the operator. Existing traffic remains under observation.'; tone = 'amber'; }
      else if (r.state === 'shifting') { title = 'Exposure is converging'; reason = 'The requested target changed. A new observation window starts after actual allocation converges.'; }
      else if (r.state === 'stable' && qualified) { title = 'Release passed'; reason = 'The final exposure stage passed its required observation, coverage and health checks.'; tone = 'green'; }
      else if (qualified) { title = 'Ready to advance'; reason = 'Required evidence is fresh and this exposure stage is qualified.'; tone = 'green'; }
      return {title, reason, verdict, phase:r.state, tone,
        canAdvance:!readOnly && qualified && !entry.historicalFailure && r.state === 'gate-ready' && nextTarget(r.desired) !== null,
        canHold:!readOnly && ['observing','gate-ready','shifting'].includes(r.state),
        canResume:!readOnly && r.state === 'paused',
        canRecover:!readOnly && r.observed > 0 && !inRecovery,
        nextTarget:nextTarget(r.desired)};
    }

    get(id) {
      const entry = this.entry(id), snapshot = entry.sim.snapshot();
      this.rememberFailure(entry, snapshot);
      snapshot.rollout.id = entry.meta.releaseId;
      snapshot.rollout.gate.reasons = snapshot.rollout.gate.reasons.map(reason => projectedText(reason,entry.meta));
      snapshot.events = snapshot.events.map(event => ({...event,detail:projectedText(event.detail,entry.meta)}));
      if (entry.meta.systemId !== 'checkout' || entry.meta.buildId) {
        // The shared rollout engine does not establish checkout-preview evidence for another system.
        snapshot.preview = null;
        snapshot.traces = [];
        snapshot.nodes = clone(entry.meta.components);
        snapshot.edges = clone(entry.meta.dependencies);
        snapshot.events = snapshot.events.filter(event => event.scope === 'rollout');
      }
      // Project source availability without mutating the underlying execution or routing state.
      if (entry.sourceMode === 'stale') {
        snapshot.rollout.metrics = clone(entry.frozen.metrics);
        snapshot.rollout.series = clone(entry.frozen.series);
        snapshot.rollout.window = clone(entry.frozen.window);
      } else if (entry.sourceMode === 'low') {
        snapshot.rollout.window.requests = Math.min(snapshot.rollout.window.requests, 180);
        snapshot.rollout.window.tenants = Math.min(snapshot.rollout.window.tenants, 6);
      }
      const checks = this.makeChecks(entry, snapshot);
      return {id, meta:clone(entry.meta), snapshot, checks,
        decision:this.decision(entry, snapshot, checks),
        freshnessSeconds:entry.sourceMode === 'stale' ? 95 + Math.max(0, snapshot.time-entry.sourceChangedAt) : 0,
        sourceMode:entry.sourceMode, historicalFailure:clone(entry.historicalFailure)};
    }

    catalog({projectId,systemId} = {}) {
      return Object.keys(this.metadata).filter(id => (!projectId || this.metadata[id].projectId === projectId) && (!systemId || this.metadata[id].systemId === systemId)).map(id => {
        const record = this.get(id), r = record.snapshot.rollout;
        return {...record, exposure:{desired:r.desired, observed:r.observed, unit:r.allocationUnit}};
      });
    }

    command(id, action, payload = {}) {
      const entry = this.entry(id), current = this.get(id), d = current.decision;
      if (entry.meta.readOnly) return {ok:false, reason:'This completed release is a read-only record.'};
      const aliases = {hold:'pause-rollout', resume:'resume-rollout', advance:'advance-rollout', recover:'rollback', regression:'inject-regression', 'preview-fixed':'set-candidate', 'preview-broken':'set-candidate', 'preview-fault':'inject-fault'};
      const native = aliases[action] || action;
      if (entry.meta.systemId !== 'checkout' && ['set-candidate','inject-fault'].includes(native)) return {ok:false,reason:'Manage this system’s verification through its preview environment.'};
      const guards = {'pause-rollout':d.canHold, 'resume-rollout':d.canResume, 'advance-rollout':d.canAdvance, rollback:d.canRecover};
      if (Object.hasOwn(guards, native) && !guards[native]) return {ok:false, reason:native === 'advance-rollout' ? 'Advancement requires fresh, sufficient, passing evidence for this stage.' : 'This action is unavailable in the current release state.'};
      if (!['pause-rollout','resume-rollout','advance-rollout','rollback','inject-regression','set-candidate','inject-fault'].includes(native)) return {ok:false, reason:'Unsupported release action.'};
      if (entry.meta.buildId && ['set-candidate','inject-fault'].includes(native)) return {ok:false,reason:'A build-backed release keeps its pinned composition. Create a separate preview to test a different candidate.'};
      if (native === 'inject-regression' && ['recovering','recovered'].includes(current.snapshot.rollout.state)) return {ok:false, reason:'The candidate is recovering or no longer serves traffic.'};
      if (native === 'advance-rollout' && payload.target != null && Number(payload.target) !== d.nextTarget) return {ok:false, reason:'Only the next qualified exposure stage may be selected.'};
      const actualPayload = native === 'advance-rollout' ? {target:d.nextTarget} : action === 'preview-fixed' ? {candidate:'fixed'} : action === 'preview-broken' ? {candidate:'broken'} : payload;
      const result = entry.sim.command(native, actualPayload);
      this.rememberFailure(entry, entry.sim.snapshot());
      this.save();
      return result.ok === false ? result : {ok:true, deployment:this.get(id)};
    }
  }
  BranchlineReleaseStore.STORAGE_KEY=STORAGE_KEY;
  return BranchlineReleaseStore;
});
