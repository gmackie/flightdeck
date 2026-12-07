(function (root) {
  'use strict';

  root.BranchlineBuildUI = function (ctx) {
    const {ui,catalog,builds,integrations,esc,icon,fmt,tag,status,button,kv,render,refresh,route,openModal,closeModal,renderModal,toast,setHTML,onPreview,onRelease} = ctx;
    const cap = value => String(value || '').replace(/(^|[-_ ])\w/g,s=>s.replace(/[-_]/g,' ').toUpperCase());
    const scope = () => ({...(ui.projectId !== 'all' ? {projectId:ui.projectId} : {}),...(ui.systemId !== 'all' ? {systemId:ui.systemId} : {})});
    const short = (value,size=12) => String(value || '').replace(/^sha256:/,'').slice(0,size);
    const duration = seconds => {const n=Math.max(0,Math.round(Number(seconds)||0));return n>=60?`${Math.floor(n/60)}m ${n%60}s`:`${n}s`;};
    const bytes = value => !Number.isFinite(Number(value))?'Not recorded':Number(value)>=1048576?`${(value/1048576).toFixed(1)} MB`:`${Math.max(1,Math.round(value/1024))} KB`;
    const tone = value => ['succeeded','cached','passed'].includes(value)?'green':['failed','error'].includes(value)?'red':['canceled','pending'].includes(value)?'amber':'blue';
    const stateIcon = value => ['succeeded','passed','cached'].includes(value)?'circleCheck':['failed','error'].includes(value)?'warning':value==='canceled'?'close':['running','queued'].includes(value)?'refresh':'circle';
    const label = value => ({succeeded:'Succeeded',cached:'Cache hit',passed:'Accepted',pending:'Pending',running:'Running',queued:'Queued',failed:'Failed',canceled:'Canceled'}[value]||cap(value));
    const identity = value => `<span class="mono build-digest" title="${esc(value||'')}">${esc(value||'Not available')}</span>`;
    const projectName = id => catalog.project(id)?.name || id;
    const empty = (title,detail,action='build-new',cta='New build') => `<div class="empty-state build-empty">${icon('box',30)}<h2>${esc(title)}</h2><p>${esc(detail)}</p>${action?button(cta,action,'primary','','plus'):''}</div>`;
    const stateBadge = value => status(label(value),tone(value),stateIcon(value));
    const current = () => builds.get(ui.buildId);
    const currentArtifact = () => builds.artifact(ui.buildArtifactId);
    const projection = () => typeof ctx.providerSnapshot==='function'?ctx.providerSnapshot(scope()):builds.providerSnapshot(scope());
    const allRuns = () => builds.list(scope());
    const allArtifacts = () => builds.artifacts(scope());
    const filteredRuns = () => allRuns().filter(b => {
      const filter=ui.buildFilter || 'all';
      return (filter==='all'||filter==='active'&&['queued','running'].includes(b.status)||filter==='attention'&&(b.status==='failed'||b.verification?.status==='failed')||filter==='ready'&&b.status==='succeeded') && `${b.id} ${b.systemName} ${b.repository} ${b.ref} ${b.revision} ${b.title}`.toLowerCase().includes((ui.buildSearch||'').toLowerCase());
    });
    const filteredArtifacts = () => allArtifacts().filter(a => `${a.name} ${a.targetId} ${a.systemName} ${a.repository} ${a.digest} ${a.revision} ${a.kind}`.toLowerCase().includes((ui.buildSearch||'').toLowerCase()));

    function normalizeSelection() {
      if(!['runs','artifacts','provider'].includes(ui.buildSection))ui.buildSection='runs';
      if(!['overview','artifacts','logs','evidence'].includes(ui.buildTab))ui.buildTab='overview';
      if(!['all','active','attention','ready'].includes(ui.buildFilter))ui.buildFilter='all';
      if(typeof ui.buildSearch!=='string')ui.buildSearch='';
      const runs=allRuns(),artifacts=allArtifacts();
      if(!runs.some(b=>b.id===ui.buildId))ui.buildId=runs.find(b=>b.status==='running')?.id||runs[0]?.id||null;
      if(!artifacts.some(a=>a.digest===ui.buildArtifactId||a.id===ui.buildArtifactId))ui.buildArtifactId=artifacts[0]?.digest||null;
    }

    function segments(items,aria) {
      return `<div class="build-segments" role="img" aria-label="${esc(aria)}">${items.map(s=>`<span class="${esc(s.status)}" title="${esc(s.name||s.id)}: ${esc(label(s.status))}"></span>`).join('')}</div>`;
    }

    function runRows() {
      const rows=filteredRuns();
      if(!rows.length)return empty('No matching builds','Change the search or status filter to see more runs.',null);
      return catalog.projects().map(p=>{
        const group=rows.filter(b=>b.projectId===p.id);if(!group.length)return '';
        return `<div class="list-label">${esc(p.name)}<span>${group.length}</span></div>${group.map(b=>`<button class="build-run-row ${ui.buildId===b.id?'selected':''}" data-action="build-open" data-id="${esc(b.id)}" ${ui.buildId===b.id?'aria-current="true"':''}>
          <span class="build-row-title"><strong>${esc(b.systemName||catalog.system(b.systemId)?.name)}</strong><span class="mono">#${esc(b.id.replace(/^build-/,''))}</span></span>
          <span class="build-row-description">${esc(b.title||b.ref)}</span>
          <span class="build-row-state">${stateBadge(b.status)}<span>${duration(b.elapsed??b.duration)}</span></span>
          ${segments(b.steps||[],`${b.systemName}: ${label(b.status)}, ${Math.round(b.progress||0)} percent`)}
          <span class="build-row-source">${icon('branch',14)}<span>${esc(b.ref)}</span><span class="mono">${esc(short(b.revision,7))}</span></span>
          <span class="build-row-footer"><span>${(b.targets||[]).length} targets · ${b.cache?.hits||0} cached</span>${b.verification?.status==='passed'?`<span class="build-accepted">${icon('verify',13)}Accepted</span>`:b.verification?.status==='failed'?'<span class="build-text-red">Verify failed</span>':`<span>Attempt ${b.attempt||1}</span>`}</span>
        </button>`).join('')}`;
      }).join('');
    }

    function artifactRows() {
      const rows=filteredArtifacts();
      if(!rows.length)return empty('No matching artifacts','Successful targets publish immutable outputs to this registry.',null);
      return rows.map(a=>`<button class="build-run-row build-artifact-list-row ${ui.buildArtifactId===a.digest?'selected':''}" data-action="build-artifact" data-id="${esc(a.digest)}" ${ui.buildArtifactId===a.digest?'aria-current="true"':''}>
        <span class="build-row-title"><strong>${esc(a.name||a.targetId)}</strong>${icon(/static/i.test(a.kind)?'globe':/worker/i.test(a.kind)?'bolt':'box',17)}</span>
        <span class="build-row-description">${esc(a.systemName||catalog.system(a.systemId)?.name)} · ${esc(cap(a.kind))}</span>
        <span class="build-row-source"><span class="mono">${esc(short(a.digest,18))}</span>${tag('Immutable','green')}</span>
        <span class="build-row-footer"><span>${esc(a.ref)}</span><span>${bytes(a.sizeBytes)}</span></span>
      </button>`).join('');
    }

    function workspace() {
      normalizeSelection();
      const section=ui.buildSection,summary=builds.summary(scope()),registry=section==='artifacts';
      return `<section class="build-workspace" aria-label="Builds and artifacts">
        <header class="build-page-head"><div><div class="build-heading-line"><h1>Builds</h1>${tag('Local simulation')}</div><p>Source in. Immutable artifacts out.</p></div><div class="build-page-actions">${button('Ready example','build-ready-example','quiet','','verify')}${button('New build','build-new','primary','','plus')}</div></header>
        <div class="build-workspace-toolbar"><div class="build-section-tabs" aria-label="Build workspace"><button class="${section==='runs'?'active':''}" data-action="build-section" data-id="runs">${icon('cpu',17)}Runs<span id="build-run-count">${summary.total||0}</span></button><button class="${registry?'active':''}" data-action="build-section" data-id="artifacts">${icon('box',17)}Artifacts<span id="build-artifact-count">${summary.artifacts||0}</span></button><button class="${section==='provider'?'active':''}" data-action="build-section" data-id="provider">${icon('plug',17)}Atlas provider</button></div><div class="build-workspace-stats" id="build-workspace-stats">${workspaceStats(summary)}</div></div>
        ${section==='provider'?`<div class="build-provider-scroll" id="build-provider-content">${providerContent()}</div>`:`<div class="build-layout ${ui.mobileOpen?'mobile-open':''}">
          <aside class="build-list" aria-label="${registry?'Artifact registry':'Build runs'}"><div class="build-list-top"><label class="search-box">${icon('search',17)}<input id="build-search" type="search" placeholder="${registry?'Find an artifact…':'Find a build…'}" aria-label="${registry?'Search artifacts':'Search builds'}" value="${esc(ui.buildSearch||'')}"></label>${!registry?`<div class="build-filters" aria-label="Filter build runs">${[['all','All'],['active','Running'],['attention','Needs attention'],['ready','Built']].map(([id,text])=>`<button class="filter ${ui.buildFilter===id?'active':''}" data-action="build-filter" data-id="${id}">${text}</button>`).join('')}</div>`:'<p class="build-list-caption">Content-addressed target outputs</p>'}</div><div class="build-list-rows" id="build-list-rows">${registry?artifactRows():runRows()}</div><div class="build-list-foot">${icon(registry?'lock':'clock',15)}<span>${registry?'Artifacts are addressed by their content digest.':'Progress follows the shared demo clock.'}</span></div></aside>
          <article class="build-detail" aria-label="${registry?'Artifact details':'Build details'}"><div id="build-detail-head">${registry?artifactHeader(currentArtifact()):runHeader(current())}</div><div class="build-detail-scroll" id="build-detail-scroll"><div id="build-detail-content">${registry?artifactContent(currentArtifact()):runContent(current())}</div></div><div id="build-detail-actions" class="build-detail-actions">${registry?artifactActions(currentArtifact()):runActions(current())}</div></article>
        </div>`}
      </section>`;
    }

    function workspaceStats(summary) {
      return `<span>${icon('activity',15)}<b>${summary.running||0}</b> running</span><span>${icon('verify',15)}<b>${summary.verified||0}</b> accepted</span>`;
    }

    function runHeader(b) {
      if(!b)return '';
      return `<header class="build-detail-header"><button class="build-back" data-action="build-back" aria-label="Back to build runs">${icon('chevronRight',15)}Builds</button><div class="build-detail-heading"><div><span class="build-overline">${esc(projectName(b.projectId))} / ${esc(b.systemName)}</span><h2>${esc(b.title||b.systemName+' build')}</h2></div><span class="build-run-id mono">${esc(b.id)}</span></div><div class="build-detail-subtitle"><span>${icon('branch',14)}${esc(b.ref)}</span><span class="mono">${esc(short(b.revision,10))}</span><span>Attempt ${b.attempt||1}</span></div><nav class="build-detail-tabs" aria-label="Build details">${[['overview','Overview'],['artifacts','Outputs'],['logs','Logs'],['evidence','Verify']].map(([id,text])=>`<button class="${ui.buildTab===id?'active':''}" data-action="build-tab" data-id="${id}">${text}${id==='artifacts'?`<span>${(b.artifactDigests||[]).length}</span>`:id==='evidence'&&b.verification?.status==='passed'?icon('circleCheck',14):''}</button>`).join('')}</nav></header>`;
    }

    function verdict(b) {
      if(b.status==='failed')return {title:'Build stopped at a failing target',detail:b.failure?.message||b.failureReason||'Inspect the failed target and its logs. Existing artifacts and prior attempts remain available.',tone:'red',icon:'warning'};
      if(b.status==='canceled')return {title:'This attempt was canceled',detail:'The attempt and its logs are retained. Retry creates a new build against the same pinned source.',tone:'amber',icon:'close'};
      if(b.status==='queued')return {title:'Build queued',detail:'The source revision and target plan are pinned. Execution begins on the demo clock.',tone:'blue',icon:'clock'};
      if(b.status==='running')return {title:'Building the selected targets',detail:'Flightdeck executes the dependency plan, reuses matching cached outputs, and publishes each successful artifact.',tone:'blue',icon:'refresh'};
      if(b.completeSystem===false)return {title:'Targets built. System composition incomplete.',detail:`These outputs are available in the artifact registry. Build the missing targets before previewing or releasing the full system: ${(b.missingTargetNames||b.missingTargets||[]).join(', ')}.`,tone:'amber',icon:'layers'};
      if(b.verification?.status==='passed')return {title:'Exact composition accepted',detail:'Verify evidence matches these artifact digests. Carry this same composition into an isolated preview or staged release.',tone:'green',icon:'verify'};
      if(b.verification?.status==='running')return {title:'Artifacts built. Verify is running.',detail:'The verification request is pinned to this manifest. Its result cannot qualify another artifact composition.',tone:'blue',icon:'verify'};
      if(b.verification?.status==='failed')return {title:'Build passed. Verification failed.',detail:b.verification.reason||'A Verify requirement failed for this composition. Inspect the receipt before preparing a new candidate.',tone:'red',icon:'verify'};
      return {title:'Artifacts ready for verification',detail:'All selected targets produced immutable outputs. Request Verify evidence before starting a release.',tone:'green',icon:'box'};
    }

    function verifyHandoff(b){
      if(!integrations)return '';
      const v=b.verification||{},verificationFailed=v.status==='failed',failed=(v.checks||[]).find(c=>c.status==='failed'||c.status==='fail'),target=(b.targets||[]).find(t=>t.status==='failed'),errors=(b.logs||[]).filter(l=>l.level==='error'),targetError=errors.filter(l=>l.targetId===target?.id&&l.targetId).at(-1),verifyError=errors.filter(l=>l.stage==='verify').at(-1);
      const reason=verificationFailed?(failed?.reason||v.reason||verifyError?.message):(targetError?.message||target?.reason||(typeof b.failure==='string'?b.failure:b.failure?.message)||b.failureReason||errors.at(-1)?.message);
      const link=integrations.verify({systemId:b.systemId,projectId:b.projectId,repository:b.repository,root:b.root,ref:b.ref,revision:b.revision,buildId:b.id,attempt:b.attempt,manifestDigest:v.subjectDigest||b.manifestDigest||builds.getCandidate?.(b.id)?.digest,artifactDigest:b.artifactDigests?.length===1?b.artifactDigests[0]:undefined,verificationId:v.id,status:verificationFailed?'failed':b.status,reason,checkId:verificationFailed?failed?.id:target?.id,checkName:verificationFailed?failed?.name:target?.name});
      return `<div class="op-provider-bar op-build-provider"><div><strong>${icon('verify',16)}Verify</strong><small>Exact build context · independent evidence resolution</small></div><a class="button quiet" href="${esc(link.url)}" target="_blank" rel="noopener noreferrer">Inspect in Verify ${icon('external',14)}</a></div>`;
    }
    function runContent(b) {
      if(!b)return empty('Choose a build','Select a run to inspect its targets, artifacts, and evidence.');
      if(ui.buildTab==='logs')return logsContent(b);
      if(ui.buildTab==='artifacts')return outputsContent(b);
      if(ui.buildTab==='evidence')return evidenceContent(b);
      const v=verdict(b);
      return `<div class="build-verdict ${v.tone}"><span class="build-verdict-icon">${icon(v.icon,23)}</span><div><span class="build-overline">${esc(label(b.status))} · ${Math.round(b.progress||0)}%</span><h2>${esc(v.title)}</h2><p>${esc(v.detail)}</p></div></div>
        ${verifyHandoff(b)}<div class="build-stages">${(b.steps||[]).map(s=>`<div class="build-stage ${esc(s.status)}" aria-label="${esc(s.name||cap(s.id))}: ${esc(label(s.status))}"><span>${icon(stateIcon(s.status),15)}<span class="build-stage-name">${esc(s.name||cap(s.id))}</span><span class="build-stage-short" aria-hidden="true">${esc(({source:'Source',plan:'Plan',build:'Build',package:'Package',publish:'Publish'})[s.id]||cap(s.id))}</span></span><small>${['succeeded','running','failed'].includes(s.status)?duration(s.elapsed??s.duration):cap(s.status)}</small></div>`).join('')}</div>
        <div class="build-key-metrics"><div><span>Targets</span><strong>${(b.targets||[]).length}<small> scoped outputs</small></strong></div><div><span>Cache reuse</span><strong>${b.cache?.hits||0}<small> / ${(b.targets||[]).length} targets</small></strong></div><div><span>Elapsed</span><strong>${duration(b.elapsed??b.duration)}</strong></div></div>
        <section class="build-section"><div class="build-section-head"><h3>Target plan</h3><span>Dependencies execute first</span></div>${targetPlan(b)}</section>
        <section class="build-section"><div class="build-section-head"><h3>Pinned source</h3>${tag('Immutable revision','blue')}</div><div class="build-source-card"><div>${icon('code',21)}<span><strong>${esc(b.repository)}</strong><span class="mono">${esc(b.root)}</span></span></div>${kv([['Commit',identity(b.revision)],['Requested ref',esc(b.ref)],['Owner',esc(catalog.system(b.systemId)?.owner||b.owner||'System owner')],['Build identity',identity(b.id)]])}</div></section>
        <div class="build-flow-note">${icon('lock',16)}<span>Build once, verify the composition, promote the same digests.</span></div>`;
    }

    function targetPlan(b) {
      if(!(b.targets||[]).length)return '<div class="info-box">No buildable targets are configured for this system.</div>';
      return `<div class="build-target-list">${b.targets.map(t=>`<div class="build-target ${esc(t.status)}"><div class="build-target-mark">${icon(/static/i.test(t.kind)?'globe':/worker/i.test(t.kind)?'bolt':'box',20)}</div><div class="build-target-copy"><div class="build-target-title"><strong>${esc(t.name||t.id)}</strong>${stateBadge(t.status||'pending')}</div><p>${esc(cap(t.kind))} · <span class="mono">${esc(t.path||b.root)}</span></p><div class="build-target-deps">${(t.dependsOn||[]).length?`${icon('layers',13)}Uses ${(t.dependsOn||[]).map(id=>esc(b.targets.find(x=>x.id===id)?.name||id)).join(' · ')}`:`${icon('code',13)}Source target`}</div>${(t.artifactDigest||t.digest)&&builds.artifact(t.artifactDigest||t.digest)?`<button class="build-output-link" data-action="build-artifact" data-id="${esc(t.artifactDigest||t.digest)}">${icon('box',13)}<span class="mono">${esc(short(t.artifactDigest||t.digest,24))}</span>${t.cacheHit?'<span>reused</span>':''}</button>`:''}</div></div>`).join('')}</div>`;
    }

    function logsContent(b) {
      const logs=b.logs||[];
      return `${verifyHandoff(b)}<div class="build-section-head"><div><h3>Execution log</h3><p>Ordered events from this build attempt</p></div>${tag(['queued','running'].includes(b.status)?'Live demo':'Retained',tone(b.status))}</div><div class="build-log-terminal" role="log" aria-label="Build execution logs" aria-live="off"><div class="build-log-terminal-head"><span>${icon('code',15)}${esc(b.id)}</span><span>${logs.length} events</span></div>${logs.length?logs.map(l=>`<div class="build-log-line ${esc(l.level||'info')}"><time>${duration(typeof l.at==='number'&&l.at>1000000000?l.at-(b.startedAt||b.createdAt||l.at):l.at)}</time><span class="build-log-stage">${esc(l.targetId||l.stage||'runner')}</span><span>${esc(l.message||l.text||'')}</span></div>`).join(''):'<p class="build-log-empty">Waiting for the runner to emit its first event.</p>'}</div><div class="build-flow-note">${icon('info',16)}<span>Runner output is deterministic demo data. Secrets and provider credentials are not used.</span></div>`;
    }

    function outputsContent(b) {
      const artifacts=(b.artifactDigests||[]).map(d=>builds.artifact(d)).filter(Boolean),candidate=builds.getCandidate?.(b.id);
      return `<div class="build-section-head"><div><h3>Published target outputs</h3><p>Every output has its own content digest.</p></div>${tag(`${artifacts.length} artifacts`,artifacts.length?'green':'')}</div>${artifacts.length?`<div class="build-output-cards">${artifacts.map(a=>`<button class="build-output-card" data-action="build-artifact" data-id="${esc(a.digest)}"><div class="build-output-card-icon">${icon(/worker/i.test(a.kind)?'bolt':'box',23)}</div><div><strong>${esc(a.name||a.targetId)}</strong><p>${esc(cap(a.kind))} · ${bytes(a.sizeBytes)}</p><span class="mono">${esc(short(a.digest,30))}</span></div><span class="build-output-card-trailing">Inspect</span></button>`).join('')}</div>`:empty(b.status==='failed'?'No artifacts published':'Outputs will appear here','Successful target outputs are published after packaging. A partial build cannot qualify a release.',null)}${candidate?`<section class="build-section"><div class="build-section-head"><h3>Composition manifest</h3>${tag('Pinned','blue')}</div><p class="build-section-intro">This manifest binds the source revision to the complete selected artifact set. Promotion keeps its digest unchanged.</p><div class="build-manifest-digest">${icon('layers',20)}${identity(candidate.digest)}</div><details class="build-json-details"><summary>Inspect manifest JSON</summary><pre class="code-block">${esc(JSON.stringify(candidate,null,2))}</pre></details></section>`:''}`;
    }

    function evidenceContent(b) {
      const v=b.verification||{status:'pending'},candidate=builds.getCandidate?.(b.id),checks=v.checks||[];
      const headings={pending:'Verify this exact candidate',running:'Verify is checking this composition',passed:'Accepted for delivery',failed:'This candidate did not qualify'};
      return `${verifyHandoff(b)}<div class="build-verdict ${tone(v.status)}"><span class="build-verdict-icon">${icon('verify',24)}</span><div><span class="build-overline">Verify · ${esc(label(v.status))}</span><h2>${headings[v.status]||'Verification evidence'}</h2><p>${v.status==='pending'?'Once the build succeeds, request a receipt against its manifest and artifact digests.':v.status==='running'?'Requirements are being evaluated against the pinned artifact set. The demo clock controls progress.':v.status==='passed'?'The receipt’s subject and artifact digests match this build. Release admission will check that binding again.':esc(v.reason||'Review the failed requirement. A new compiled output needs its own verification receipt.')}</p></div></div>
        ${candidate?`<section class="build-section"><div class="build-section-head"><h3>Evidence binding</h3>${tag('Exact composition','blue')}</div>${kv([['Subject manifest',identity(v.subjectDigest||candidate.digest)],['Artifact set',`${candidate.artifacts?.length||0} immutable target digests`],['Receipt',v.id?identity(v.id):'Not issued'],['Policy',esc(v.policyVersion||'Release acceptance policy')],['Evidence source','Verify adapter · local simulation']])}</section>`:`<div class="build-section info-box">A successful build is required before requesting verification. ${b.status==='failed'?'This attempt’s failed targets must be resolved in a new candidate.':'The request will bind to the manifest created when all targets succeed.'}</div>`}
        ${checks.length?`<section class="build-section"><div class="build-section-head"><h3>Acceptance requirements</h3><span>${checks.filter(c=>['passed','succeeded'].includes(c.status)).length} / ${checks.length} passed</span></div><div class="build-evidence-checks">${checks.map(c=>`<div class="build-evidence-check ${esc(c.status||'pending')}">${icon(stateIcon(c.status),19)}<span><strong>${esc(c.name||c.id)}</strong><p>${esc(c.detail||c.message||c.reason||'Evaluated against the pinned candidate.')}</p></span>${stateBadge(c.status||'pending')}</div>`).join('')}</div></section>`:''}
        ${v.status==='passed'||v.status==='failed'?`<details class="build-json-details build-section"><summary>Inspect verification receipt</summary><pre class="code-block">${esc(JSON.stringify(v,null,2))}</pre></details>`:''}
        <div class="build-flow-note">${icon('lock',16)}<span>Environment observations still qualify each rollout stage after admission.</span></div>`;
    }

    function runActions(b) {
      if(!b)return button('New build','build-new','primary','','plus');
      let actions='',hint='';
      if(['queued','running'].includes(b.status)){hint='Source and target plan are pinned for this attempt.';actions=button('View logs','build-tab','quiet','data-id="logs"','code')+button('Cancel build','build-cancel-review','quiet','','close');}
      else if(['failed','canceled'].includes(b.status)){hint='Retry keeps the same source. Each attempt is retained.';actions=button('New candidate','build-new','quiet',`data-system="${esc(b.systemId)}"`,'plus')+button('Retry build','build-retry','primary','','refresh');}
      else if(b.completeSystem===false){hint='Full-system delivery needs every required output.';actions=button('Inspect outputs','build-tab','quiet','data-id="artifacts"','box')+button('Build full system','build-complete','primary','','layers');}
      else if(b.verification?.status==='passed'){hint='Promote these exact accepted artifacts.';actions=button('Create preview','build-handoff','quiet','data-id="preview"','branch')+button('Start release','build-handoff','primary','data-id="release"','release');}
      else if(b.verification?.status==='running'){hint='A preview can run while Verify evaluates this candidate.';actions=button('Create preview','build-handoff','quiet','data-id="preview"','branch')+button('View evidence','build-tab','primary','data-id="evidence"','verify');}
      else if(b.verification?.status==='failed'){hint='Preview for investigation. Release admission remains blocked.';actions=button('Create preview','build-handoff','quiet','data-id="preview"','branch')+button('New candidate','build-new','primary',`data-system="${esc(b.systemId)}"`,'plus');}
      else {hint='Preview the outputs or request release acceptance.';actions=button('Create preview','build-handoff','quiet','data-id="preview"','branch')+button('Request Verify','build-verify','primary','','verify');}
      return `<span class="build-action-hint">${esc(hint)}</span><div class="build-action-buttons">${actions}</div>`;
    }

    function artifactHeader(a) {
      if(!a)return '';
      return `<header class="build-detail-header build-artifact-header"><button class="build-back" data-action="build-back" aria-label="Back to artifact registry">${icon('chevronRight',15)}Artifacts</button><div class="build-detail-heading"><div><span class="build-overline">${esc(a.systemName||catalog.system(a.systemId)?.name)} / ${esc(cap(a.kind))}</span><h2>${esc(a.name||a.targetId)}</h2></div>${tag('Immutable','green')}</div><div class="build-detail-subtitle"><span>${icon('box',14)}${esc(short(a.digest,20))}</span><span>${bytes(a.sizeBytes)}</span></div></header>`;
    }

    function artifactContent(a) {
      if(!a)return empty('Artifact registry','Published outputs appear here with source and build provenance.',null);
      const producer=builds.get(a.buildId),related=(a.buildIds||[a.buildId]).map(id=>builds.get(id)).filter(Boolean),provenance=a.provenance||{};
      return `<div class="build-artifact-hero"><div>${icon(/worker/i.test(a.kind)?'bolt':/static/i.test(a.kind)?'globe':'box',35)}</div><span><h2>${esc(cap(a.kind))}</h2><p>Published output for ${esc(a.targetId)}. Its identity stays the same wherever it is deployed.</p></span></div>
        <section class="build-section"><div class="build-section-head"><h3>Content identity</h3>${tag('Content addressed','green')}</div><div class="build-manifest-digest">${icon('lock',18)}${identity(a.digest)}</div>${kv([['Repository',esc(a.repository)],['Monorepo root',identity(a.root)],['Source revision',identity(a.revision)],['Target',esc(a.targetId)],['Recipe',esc(typeof a.recipe==='object'?JSON.stringify(a.recipe):a.recipe||'Pinned build recipe')],['Toolchain',esc(typeof a.toolchain==='object'?JSON.stringify(a.toolchain):a.toolchain||'Pinned toolchain')],['Payload size',bytes(a.sizeBytes)+' · illustrative'],['Output storage','Synthetic descriptor · executable blob not stored']])}</section>
        <section class="build-section"><div class="build-section-head"><h3>Build provenance</h3><span>${related.length} ${related.length===1?'attempt':'attempts'}</span></div><div class="build-related-list">${related.map(b=>`<button data-action="build-open" data-id="${esc(b.id)}">${icon('cpu',20)}<span><strong>${esc(b.id)}${b.id===a.buildId?' · producer':' · cache reuse'}</strong><small>${esc(b.ref)} · ${esc(short(b.revision,10))}</small></span>${stateBadge(b.status)}</button>`).join('')||`<p class="build-section-intro">Producer ${esc(a.buildId||'not recorded')} is outside the current build snapshot.</p>`}</div></section>
        <section class="build-section"><div class="build-section-head"><h3>Verification context</h3></div>${producer?.verification?.status==='passed'?`<div class="info-box green"><strong>Included in an accepted composition.</strong> Verify qualified the complete manifest from ${esc(producer.id)}. This output retains its digest when reused, while each new composition is checked separately.</div>`:`<div class="info-box">Artifact publication confirms a successful target build. Acceptance is attached to a complete composition and its Verify receipt.</div>`}</section>
        <details class="build-json-details build-section"><summary>Inspect artifact provenance</summary><pre class="code-block">${esc(JSON.stringify({...provenance,digest:a.digest,buildId:a.buildId,buildIds:a.buildIds,simulated:true},null,2))}</pre></details>`;
    }

    function artifactActions(a) {
      return a?`<span class="build-action-hint">Select the producing build to inspect its full composition.</span><div class="build-action-buttons">${button('Copy digest','build-copy-digest','quiet',`data-id="${esc(a.digest)}"`,'code')}${button('Open build','build-open','primary',`data-id="${esc(a.buildId)}"`,'cpu')}</div>`:'';
    }

    function providerContent() {
      const snapshot=projection(),entities=snapshot.entities||[],relations=snapshot.relations||[];
      const kinds=[...new Set(entities.map(e=>e.kind||e.type||'Entity'))];
      return `<div class="build-provider-content"><div class="build-provider-intro"><span class="build-provider-icon">${icon('plug',30)}</span><div><span class="build-overline">Flightdeck → Atlas</span><h2>Delivery context, where people find it</h2><p>Atlas can show who built an artifact, which source it came from, and which composition Verify accepted. Flightdeck retains the build history and command surface.</p></div>${tag('Read projection','blue')}</div><div class="build-provider-metrics"><div><strong>${entities.length}</strong><span>entities</span></div><div><strong>${relations.length}</strong><span>relations</span></div><div><strong>${kinds.length}</strong><span>entity kinds</span></div></div>
        <div class="build-provider-grid"><section><div class="build-section-head"><h3>Published context</h3></div><div class="build-provider-contract"><div>${icon('cpu',21)}<span><strong>Build</strong><p>Source revision, targets, attempts, status, and artifacts.</p></span>${tag('Flightdeck')}</div><div>${icon('box',21)}<span><strong>Artifact</strong><p>Content digest, recipe, toolchain, and provenance.</p></span>${tag('Flightdeck')}</div><div>${icon('verify',21)}<span><strong>Evidence reference</strong><p>The exact subject and result of a Verify receipt.</p></span>${tag('Verify')}</div></div><div class="build-section info-box">Atlas stores a discovery projection. Build, cancel, verify, and release actions return to the system that owns them.</div></section><section><div class="build-section-head"><h3>Provider snapshot</h3>${button('Refresh','build-provider-refresh','quiet','','refresh')}</div>${kv([['Provider',esc(snapshot.provider||snapshot.providerId||'branchline')],['Scope',ui.systemId!=='all'?esc(catalog.system(ui.systemId)?.name):ui.projectId!=='all'?esc(projectName(ui.projectId)):'All projects'],['Revision / cursor',esc(String(snapshot.cursor||snapshot.revision||'Current demo snapshot'))],['Transport','Read-only adapter contract'],['Connection','Local projection · not connected to Atlas']])}</section></div>
        <details class="build-json-details build-section" open><summary>Inspect provider payload</summary><pre id="build-provider-json" class="code-block">${esc(JSON.stringify(snapshot,null,2))}</pre></details></div>`;
    }

    function openBuild(id) {
      const b=builds.get(id);if(!b){toast('That build is not available in this demo.');return;}
      if(ui.projectId!=='all'&&ui.projectId!==b.projectId||ui.systemId!=='all'&&ui.systemId!==b.systemId){ui.projectId=b.projectId;ui.systemId=b.systemId;}
      ui.view='builds';ui.buildSection='runs';ui.buildId=b.id;ui.buildTab='overview';ui.buildFilter='all';ui.buildSearch='';ui.mobileOpen=true;closeModal();route();render();
    }

    function openArtifact(id) {
      const a=builds.artifact(id);if(!a){toast('The target has not published this artifact yet.');return;}
      if(ui.projectId!=='all'&&ui.projectId!==a.projectId||ui.systemId!=='all'&&ui.systemId!==a.systemId){ui.projectId=a.projectId;ui.systemId=a.systemId;}
      ui.view='builds';ui.buildSection='artifacts';ui.buildArtifactId=a.digest;ui.buildSearch='';ui.mobileOpen=true;closeModal();route();render();
    }

    function beginNew(systemId) {
      const sys=catalog.system(systemId)||catalog.system(ui.systemId)||catalog.systems(scope())[0]||catalog.systems()[0];
      if(!sys){toast('Register a system before planning a build.');return;}
      const targets=builds.targets(sys.id);
      ui.buildWizard={step:1,systemId:sys.id,ref:'main',revision:'',targetIds:targets.map(t=>t.id),scenario:'healthy',plan:null,error:''};
      openModal('build-new');
    }

    function collectWizard() {
      const form=document.getElementById('build-form'),w=ui.buildWizard;if(!form||!w)return;
      const data=new FormData(form);
      for(const name of ['systemId','ref','revision','scenario'])if(data.has(name))w[name]=String(data.get(name)).trim();
      if(w.step===1)w.targetIds=data.getAll('targetIds').map(String);
    }

    function formInput(name,text,value,placeholder='') {
      return `<label class="build-form-field"><span>${text}</span><input name="${name}" value="${esc(value||'')}" placeholder="${esc(placeholder)}" ${name==='revision'?'spellcheck="false" autocapitalize="off" autocomplete="off"':'autocomplete="off"'}></label>`;
    }

    function newModal() {
      const w=ui.buildWizard;if(!w)return null;
      const sys=catalog.system(w.systemId),targets=builds.targets(w.systemId);
      let body=`<div class="build-wizard-progress"><span class="${w.step===1?'active':'done'}">Source & targets</span><span class="${w.step===2?'active':''}">Review plan</span></div><form id="build-form" novalidate>`;
      if(w.step===1){
        body+=`<p class="build-form-intro">Build the parts of a repository that belong to one system.</p><div class="build-form-grid"><label class="build-form-field"><span>System</span><select name="systemId" id="build-system-select">${catalog.projects().map(p=>`<optgroup label="${esc(p.name)}">${catalog.systems({projectId:p.id}).map(s=>`<option value="${esc(s.id)}" ${s.id===w.systemId?'selected':''}>${esc(s.name)}</option>`).join('')}</optgroup>`).join('')}</select></label>${formInput('ref','Branch or tag',w.ref,'main')}</div><div class="build-repo-scope">${icon('code',20)}<span><strong>${esc(sys?.repo)}</strong><small class="mono">${esc(sys?.root)}</small></span>${tag('Monorepo scope')}</div><fieldset class="build-target-picker"><legend>Build targets <small>Dependencies are included automatically.</small></legend>${targets.length?targets.map(t=>`<label class="build-target-option"><input type="checkbox" name="targetIds" value="${esc(t.id)}" ${w.targetIds.includes(t.id)?'checked':''}><span><strong>${esc(t.name||t.id)}</strong><small>${esc(cap(t.kind))}${(t.dependsOn||[]).length?' · uses '+t.dependsOn.map(id=>esc(targets.find(x=>x.id===id)?.name||id)).join(', '):''}</small></span>${icon(/worker/i.test(t.kind)?'bolt':'box',19)}</label>`).join(''):'<p class="build-section-intro">This system has no configured build targets.</p>'}</fieldset><details class="build-options"><summary>Source pin & demo scenario</summary><div class="build-form-grid one-column">${formInput('revision','Exact commit (optional)',w.revision,'Full 40-character commit SHA')}<span class="build-field-help">An empty commit resolves the requested ref to a stable demo revision when you review the plan.</span><label class="build-form-field"><span>Demo outcome</span><select name="scenario"><option value="healthy" ${w.scenario==='healthy'?'selected':''}>Successful build and verification</option><option value="compile-failure" ${w.scenario==='compile-failure'?'selected':''}>Build target failure</option><option value="verification-failure" ${w.scenario==='verification-failure'?'selected':''}>Successful build, failed Verify requirement</option></select></label></div></details>`;
      }else{
        const plan=w.plan;
        body+=`<p class="build-form-intro">This plan pins the revision, target recipes, and cache inputs before the runner starts.</p>${kv([['System',esc(sys?.name)],['Repository',esc(plan.repository||plan.repo||sys?.repo)],['Root',identity(plan.root||sys?.root)],['Resolved commit',identity(plan.revision)],['Requested ref',esc(plan.ref)],['Estimated duration',duration(plan.estimatedSeconds)],['Cache reuse',`${plan.cacheHits||0} hits · ${plan.cacheMisses??plan.targets?.filter(t=>!t.cacheHit).length??0} targets to build`]])}<div class="build-plan-targets">${(plan.targets||[]).map(t=>`<div>${icon(t.cacheHit?'refresh':'box',18)}<span><strong>${esc(t.name||t.id)}</strong><small>${esc(t.recipe||t.kind||'Pinned recipe')}</small></span>${tag(t.cacheHit?'Reuse artifact':'Build output',t.cacheHit?'green':'blue')}</div>`).join('')}</div><div class="info-box">${w.scenario==='compile-failure'?'This scenario demonstrates a build failure. Retry preserves the source revision and creates another attempt.':w.scenario==='verification-failure'?'The build will succeed, and the Verify fixture will report a failed requirement. Delivery remains blocked.':'The demo simulates this pinned build plan. Published outputs retain immutable digests across retries and promotion.'}</div>`;
      }
      body+=`${w.error?`<p class="build-form-error" role="alert">${esc(w.error)}</p>`:''}</form>`;
      const actions=button(w.step===1?'Cancel':'Back',w.step===1?'build-close':'build-wizard-back','quiet')+button(w.step===1?'Review build plan':'Start build',w.step===1?'build-plan':'build-start','primary','type="submit" form="build-form"',w.step===1?'layers':'play');
      return {title:w.step===1?'New build':'Review build plan',wide:true,body,actions,footer:actions};
    }

    function handoffModal() {
      const data=ui.modalData||{},b=builds.get(data.buildId||ui.buildId),candidate=b&&builds.getCandidate(b.id);
      if(!candidate)return null;
      const preview=data.kind==='preview',environment=preview?'preview':data.environment||'staging';
      const result=preview?builds.composePreview(b.id):builds.compose(b.id,{environment}),manifest=result.manifest||candidate;
      const body=`<p>${preview?'Create a new isolated environment from the published artifact composition. Its dataset and runtime boundaries will be verified after provisioning.':'Admit this accepted composition into a new release. Each rollout stage will collect its own runtime evidence.'}</p><div class="build-handoff-summary"><span>${icon(preview?'branch':'release',24)}</span><div><strong>${esc(b.systemName)}</strong><p>${esc(b.id)} · ${esc(b.ref)} · ${esc(short(b.revision,10))}</p></div>${tag(result.ok?(preview?'Published':'Accepted'):'Blocked',result.ok?'green':'red')}</div>${!preview?`<label class="build-form-field build-section"><span>Target environment</span><select id="build-release-environment" name="environment">${['staging','beta','production'].map(env=>`<option value="${env}" ${environment===env?'selected':''}>${cap(env)}</option>`).join('')}</select></label>`:''}<div class="build-section">${kv([['Manifest',identity(manifest.digest)],['Artifacts',`${manifest.artifacts?.length||0} pinned target outputs`],['Verify status',stateBadge(manifest.verification?.status||'pending')],['Verify receipt',manifest.verification?.id?identity(manifest.verification.id):'Not issued'],['Policy',esc(manifest.verification?.policyVersion||b.verification?.policyVersion||'Release acceptance')]])}</div><div class="build-handoff-artifacts">${(manifest.artifacts||[]).map(a=>`<div><strong>${esc(a.name||a.targetId)}</strong><span class="mono">${esc(short(a.digest,24))}</span></div>`).join('')}</div><div class="build-section info-box green"><strong>These artifacts will be reused.</strong> Changing the environment does not rebuild this source or change the composition digest.${preview?' Preview creation does not confer release acceptance.':''}</div>${!result.ok||data.error?`<p class="build-form-error" role="alert">${esc(data.error||result.reason)}</p>`:''}`;
      const actions=button('Cancel','build-close','quiet')+button(preview?'Create preview':'Start release','build-handoff-confirm','primary',result.ok?'':'disabled',preview?'branch':'release');
      return {title:preview?'Preview this composition':'Release this composition',wide:true,body,actions,footer:actions};
    }

    function modal() {
      if(ui.modal==='build-new')return newModal();
      if(ui.modal==='build-handoff')return handoffModal();
      if(ui.modal==='build-cancel'){
        const b=current();if(!b)return null;
        const actions=button('Keep running','build-close','quiet')+button('Cancel build','build-cancel','danger','','close');
        return {title:'Cancel this build?',body:`<p>Stop the current attempt. Its source, logs, and completed target artifacts will remain available in the build history.</p>${kv([['Build',esc(b.id)],['System',esc(b.systemName)],['Revision',identity(b.revision)]])}`,actions,footer:actions};
      }
      return null;
    }

    function act(action,el) {
      if(!action.startsWith('build-'))return false;
      const id=el?.dataset?.id;
      if(action==='build-open')openBuild(id);
      else if(action==='build-artifact')openArtifact(id);
      else if(action==='build-back'){ui.mobileOpen=false;route();render();}
      else if(action==='build-section'){ui.buildSection=id;ui.buildSearch='';ui.mobileOpen=false;normalizeSelection();route();render();}
      else if(action==='build-filter'){ui.buildFilter=id;const rows=filteredRuns();if(rows.length&&!rows.some(b=>b.id===ui.buildId))ui.buildId=rows[0].id;ui.mobileOpen=false;route();render();}
      else if(action==='build-tab'){ui.buildTab=id;route();render();}
      else if(action==='build-new')beginNew(el?.dataset?.system);
      else if(action==='build-complete'){const b=current();if(b){beginNew(b.systemId);ui.buildWizard.ref=b.ref;ui.buildWizard.revision=b.revision;ui.buildWizard.scenario=b.scenario||'healthy';renderModal();}}
      else if(action==='build-close')closeModal();
      else if(action==='build-ready-example'){const b=allRuns().find(b=>b.id==='build-4114'&&b.verification?.status==='passed')||allRuns().find(b=>b.verification?.status==='passed')||builds.list().find(b=>b.verification?.status==='passed');if(b)openBuild(b.id);else toast('Run a successful build and request Verify to create an accepted example.');}
      else if(action==='build-plan'){
        collectWizard();const w=ui.buildWizard;if(!w)return true;
        const result=builds.plan({systemId:w.systemId,ref:w.ref,revision:w.revision||undefined,targetIds:w.targetIds,scenario:w.scenario});
        if(result.ok){w.plan=result.plan;w.step=2;w.error='';}else w.error=result.reason||'The plan could not be resolved.';
        renderModal();
      }
      else if(action==='build-wizard-back'){ui.buildWizard.step=1;ui.buildWizard.error='';renderModal();}
      else if(action==='build-start'){
        const w=ui.buildWizard;if(!w?.plan)return true;
        const result=builds.start({plan:w.plan});
        if(!result.ok){w.error=result.reason||'The build could not be started.';renderModal();return true;}
        ui.projectId=result.build.projectId;ui.systemId=result.build.systemId;openBuild(result.build.id);toast('Build started against the reviewed revision and targets.');
      }
      else if(action==='build-cancel-review')openModal('build-cancel');
      else if(action==='build-cancel'){
        const result=builds.cancel(ui.buildId);if(!result.ok)toast(result.reason);else{closeModal();refresh();toast('Build canceled. The attempt and its logs are retained.');}
      }
      else if(action==='build-retry'){
        const result=builds.retry(ui.buildId);if(!result.ok)toast(result.reason);else{openBuild(result.build.id);toast('A new attempt started against the same pinned source.');}
      }
      else if(action==='build-verify'){
        const result=builds.verify(ui.buildId);if(!result.ok)toast(result.reason);else{ui.buildTab='evidence';route();render();toast('Verify requested for this exact artifact composition.');}
      }
      else if(action==='build-handoff')openModal('build-handoff',{kind:id,buildId:ui.buildId,environment:'staging',error:''});
      else if(action==='build-handoff-confirm'){
        const data=ui.modalData||{},preview=data.kind==='preview',environment=preview?'preview':data.environment||'staging';
        const composition=preview?builds.composePreview(data.buildId||ui.buildId):builds.compose(data.buildId||ui.buildId,{environment});
        if(!composition.ok){data.error=composition.reason;renderModal();return true;}
        const handler=preview?onPreview:onRelease;
        if(typeof handler!=='function'){data.error='The Delivery handoff is unavailable.';renderModal();return true;}
        const result=handler(composition.manifest);
        if(result?.ok===false){if(ui.modal==='build-handoff'){ui.modalData.error=result.reason||'Delivery did not accept the composition.';renderModal();}else toast(result.reason||'Delivery did not accept the composition.');}
      }
      else if(action==='build-provider-refresh'){setHTML('build-provider-content',providerContent());toast('Provider projection refreshed from the current build state.');}
      else if(action==='build-copy-digest'){
        if(!navigator.clipboard?.writeText)toast('Copy is unavailable here. Select the digest in Content identity.');
        else navigator.clipboard.writeText(id||'').then(()=>toast('Artifact digest copied.')).catch(()=>toast('Copy is unavailable here. Select the digest in Content identity.'));
      }
      return true;
    }

    function input(event) {
      if(event.target.id==='build-search'){
        ui.buildSearch=event.target.value;setHTML('build-list-rows',ui.buildSection==='artifacts'?artifactRows():runRows());
      }
      if(event.target.closest('#build-form'))collectWizard();
    }

    function change(event) {
      if(event.target.id==='build-system-select'){
        collectWizard();const w=ui.buildWizard;w.targetIds=builds.targets(w.systemId).map(t=>t.id);w.plan=null;w.error='';renderModal();
      }else if(event.target.id==='build-release-environment'){
        ui.modalData.environment=event.target.value;ui.modalData.error='';renderModal();
      }else if(event.target.closest('#build-form'))collectWizard();
    }

    function refreshViews() {
      if(ui.view!=='builds')return;
      normalizeSelection();const summary=builds.summary(scope());setHTML('build-workspace-stats',workspaceStats(summary));setHTML('build-run-count',String(summary.total||0));setHTML('build-artifact-count',String(summary.artifacts||0));
      if(ui.buildSection==='provider')return;
      const registry=ui.buildSection==='artifacts';
      setHTML('build-list-rows',registry?artifactRows():runRows());
      setHTML('build-detail-head',registry?artifactHeader(currentArtifact()):runHeader(current()));
      const scroll=document.getElementById('build-detail-scroll'),details=[...document.querySelectorAll('#build-detail-content details')].map(d=>d.open);
      setHTML('build-detail-content',registry?artifactContent(currentArtifact()):runContent(current()));
      document.querySelectorAll('#build-detail-content details').forEach((d,i)=>{if(details[i]!==undefined)d.open=details[i];});
      setHTML('build-detail-actions',registry?artifactActions(currentArtifact()):runActions(current()));
      if(scroll&&ui.buildTab==='logs'&&scroll.scrollHeight-scroll.scrollTop-scroll.clientHeight<80)scroll.scrollTop=scroll.scrollHeight;
    }

    function toolResult(name) {
      if(name==='builds_list'||name==='build_list')return {simulated:true,scope:scope(),builds:allRuns()};
      if(name==='build_get')return current()||{ok:false,reason:'No build in this scope.'};
      if(name==='build_artifacts_list')return {simulated:true,artifacts:allArtifacts()};
      if(name==='build_artifact_get')return currentArtifact()||{ok:false,reason:'No artifact in this scope.'};
      if(name==='build_manifest_get'||name==='release_manifest_get')return current()?(builds.getCandidate(current().id)||{ok:false,reason:'This build has not published a complete candidate manifest.'}):{ok:false,reason:'No build in this scope.'};
      if(name==='atlas_build_provider'||name==='build_provider_snapshot'||name==='atlas_provider_snapshot')return projection();
      if(name==='build_plan'){const sys=catalog.system(ui.systemId)||catalog.systems(scope())[0];return sys?builds.plan({systemId:sys.id,ref:'main',targetIds:builds.targets(sys.id).map(t=>t.id)}):{ok:false,reason:'No system in this scope.'};}
      return null;
    }

    normalizeSelection();
    return {workspace,modal,act,input,change,refresh:refreshViews,normalizeSelection,toolResult};
  };
})(typeof window==='undefined'?globalThis:window);
