(function (root) {
  'use strict';
  root.BranchlineWorkspaceUI = function (ctx) {
    const {ui, catalog, store, previews, delivery, builds, flightPlans, esc, icon, fmt, tag, status, button, kv, render, refresh, route, openModal, closeModal, toast, setHTML} = ctx;
    const cap = s => String(s || '').charAt(0).toUpperCase() + String(s || '').slice(1);
    const scope = () => ({...(ui.projectId !== 'all' ? {projectId:ui.projectId} : {}), ...(ui.systemId !== 'all' ? {systemId:ui.systemId} : {})});
    const systemName = id => catalog.system(id)?.name || id;
    const projectName = id => catalog.project(id)?.name || id;
    const inScope = record => (ui.projectId === 'all' || record.projectId === ui.projectId) && (ui.systemId === 'all' || record.systemId === ui.systemId);
    const releases = () => store.catalog().filter(r => inScope(r.meta));
    const environments = () => previews.list(scope());
    const currentPreview = () => previews.list().find(e => e.id === ui.previewId) || null;
    const active = e => !['destroyed','destroying'].includes(e.state);
    const previewAttention = e => active(e) && (['failed','invalidated'].includes(e.verification.status) || e.remainingSeconds < 3600);
    const tone = state => ['passed','ready'].includes(state) ? 'green' : state === 'failed' ? 'red' : ['invalidated','suspended','destroying'].includes(state) ? 'amber' : 'blue';
    const verdictLabel = v => ({passed:'Tests passed',failed:'Tests failed',running:'Tests running',pending:'Not verified',invalidated:'Verification outdated'}[v] || cap(v));
    const ttl = seconds => seconds <= 0 ? 'Expired' : seconds < 3600 ? `${Math.ceil(seconds/60)}m left` : `${Math.floor(seconds/3600)}h ${Math.floor(seconds%3600/60)}m left`;
    const time = n => new Date(n*1000).toLocaleTimeString('en-US',{hour:'2-digit',minute:'2-digit',second:'2-digit',timeZone:'America/Detroit',hour12:false});
    const date = n => new Date(n*1000).toLocaleString('en-US',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZone:'America/Detroit'});
    const resourceIcon = kind => /database|sql|d1|postgres|turso/i.test(kind) ? 'database' : /queue|consumer|async/i.test(kind) ? 'queue' : /object|storage|bucket/i.test(kind) ? 'box' : /frontend|web/i.test(kind) ? 'globe' : /worker|api|function/i.test(kind) ? 'bolt' : 'cpu';
    const stepBar = (states, label, invalid=false) => `<div class="fleet-progress ${invalid?'historical':''}" aria-label="${esc(label)}">${states.map(s=>`<span class="${esc(s)}"></span>`).join('')}</div>`;
    const previewProgress = e => stepBar(e.verification.scenarios.map(s=>s.status==='passed'?'done':s.status==='failed'?'failed':s.status==='running'?'running':''),`${e.verification.passed} of ${e.verification.total} scenarios passed${e.verification.status==='invalidated'?' in a historical run':''}`,e.verification.status==='invalidated');
    const empty = (title, detail, action='create-preview', label='Create preview') => `<div class="empty-state contextual-empty">${icon('branch',30)}<h2>${esc(title)}</h2><p>${esc(detail)}</p>${button(label,action,'primary','','plus')}</div>`;

    function normalizeSelection() {
      if (ui.projectId !== 'all' && !catalog.project(ui.projectId)) ui.projectId = 'all';
      const sys = catalog.system(ui.systemId);
      if (ui.systemId !== 'all' && (!sys || (ui.projectId !== 'all' && sys.projectId !== ui.projectId))) ui.systemId = 'all';
      const rs = releases();
      if (!rs.some(r=>r.id===ui.selected) && rs.length) ui.selected=rs[0].id;
      if(delivery){
        const ds=delivery.list(scope()),as=delivery.artifacts(scope());
        if(!ds.some(t=>t.id===ui.nativeSystem))ui.nativeSystem=ds[0]?.id||null;
        if(!as.some(a=>a.id===ui.artifactId))ui.artifactId=as[0]?.id||null;
      }
      const es = environments();
      if (!es.some(e=>e.id===ui.previewId)) ui.previewId=es.find(active)?.id || es[0]?.id || null;
      if(builds){
        const bs=builds.list(scope());
        if(!bs.some(b=>b.id===ui.buildId))ui.buildId=bs[0]?.id||null;
        const artifacts=builds.artifacts(scope());
        if(!artifacts.some(a=>a.digest===ui.buildArtifactId||a.id===ui.buildArtifactId))ui.buildArtifactId=artifacts[0]?.digest||null;
      }
    }

    function setScope(projectId='all', systemId='all') {
      ui.projectId=projectId;ui.systemId=systemId;ui.search='';ui.previewSearch='';ui.systemSearch='';ui.buildSearch='';ui.flightSearch='';ui.flightFilter='all';ui.filter='all';ui.previewFilter='active';ui.buildFilter='all';ui.mobileOpen=false;ui.artifactOpen=false;
      ui.dashboardSearch='';ui.dashboardFilter='all';ui.controlId=null;ui.controlDetail=false;ui.observatoryId=null;ui.observatoryOpen=false;
      if(ui.view==='flight-detail'&&!inScope(flightPlans?.run(ui.diagnosticRunId)||{})){ui.view='dashboard';ui.diagnosticRunId=null;ui.diagnosticLegId=null;}
      normalizeSelection();closeModal();route();render();
    }

    function routeState(push=true) {
      let path=`#/${ui.view}`;
      if(ui.view==='control')path+='/'+encodeURIComponent(ui.controlTab||'resources');
      if(ui.view==='environments'&&ui.observatoryOpen&&ui.observatoryId)path+='/'+encodeURIComponent(ui.observatoryId)+'/'+encodeURIComponent(ui.observatoryTab||'system');
      if(ui.view==='flight-detail'){const run=flightPlans?.run(ui.diagnosticRunId);path='#/flights/'+encodeURIComponent(run?.planId||ui.flightPlanId||'unknown');}
      if(ui.view==='state'&&delivery?.list(scope()).some(t=>t.id===ui.nativeSystem))path+=`/${encodeURIComponent(ui.nativeSystem)}`;
      if(ui.view==='artifacts'&&ui.artifactOpen&&delivery?.artifacts(scope()).some(a=>a.id===ui.artifactId))path+=`/${encodeURIComponent(ui.artifactId)}`;
      if(ui.view==='deployments' && ui.mobileOpen && releases().some(r=>r.id===ui.selected))path+=`/${encodeURIComponent(ui.selected)}/${ui.tab}`;
      if(ui.view==='previews' && ui.mobileOpen && currentPreview())path+=`/${encodeURIComponent(ui.previewId)}/${ui.previewTab}`;
      if(ui.view==='builds'){
        if(ui.buildSection==='provider')path+='/provider';
        else if(ui.buildSection==='artifacts')path+='/artifacts'+(ui.mobileOpen&&ui.buildArtifactId?'/'+encodeURIComponent(ui.buildArtifactId):'');
        else if(ui.mobileOpen&&builds?.get(ui.buildId))path+='/'+encodeURIComponent(ui.buildId)+'/'+ui.buildTab;
      }
      if(ui.view==='flights'&&flightPlans?.plan(ui.flightPlanId))path+='/'+encodeURIComponent(ui.flightPlanId);
      const q=new URLSearchParams();
      if(ui.view==='control'&&ui.controlId&&ui.controlDetail)q.set('id',ui.controlId);
      if(ui.projectId!=='all')q.set('project',ui.projectId);
      if(ui.systemId!=='all')q.set('system',ui.systemId);
      if(ui.view==='previews'&&ui.previewFilter!=='active')q.set('filter',ui.previewFilter);
      if(ui.view==='flights'&&ui.flightPlanId){if(ui.flightRunId)q.set('run',ui.flightRunId);if(ui.flightTab!=='route')q.set('tab',ui.flightTab);}
      if(ui.view==='flight-detail'){if(ui.diagnosticRunId)q.set('run',ui.diagnosticRunId);if(ui.diagnosticLegId)q.set('leg',ui.diagnosticLegId);q.set('detail',ui.diagnosticTab||'overview');}
      const target=path+(q.size?'?'+q.toString():'');
      if(location.hash!==target)(push?history.pushState:history.replaceState).call(history,null,'',target);
    }

    function readRoute() {
      const [raw,query='']=location.hash.replace(/^#\/?/,'').split('?');
      const parts=raw.split('/').map(p=>{try{return decodeURIComponent(p);}catch(_){return '';}}),q=new URLSearchParams(query);
      ui.view=['dashboard','flights','delivery','artifacts','state','deployments','previews','inbox','systems','builds','control','environments'].includes(parts[0])?parts[0]:'dashboard';
      ui.projectId=q.get('project')||'all';ui.systemId=q.get('system')||'all';
      ui.previewFilter=['active','attention','suspended','archived'].includes(q.get('filter'))?q.get('filter'):'active';
      if(ui.systemId!=='all' && catalog.system(ui.systemId))ui.projectId=catalog.system(ui.systemId).projectId;
      ui.mobileOpen=false;ui.artifactOpen=false;
      if(ui.view==='control'){ui.controlTab=['resources','plans','recovery','providers','runtime','mcp'].includes(parts[1])?parts[1]:'resources';ui.controlId=q.get('id');ui.controlDetail=!!ui.controlId;}
      if(ui.view==='environments'){ui.observatoryId=parts[1]||null;ui.observatoryTab=['system','data','tests','lifecycle'].includes(parts[2])?parts[2]:'system';ui.observatoryOpen=!!parts[1];}
      if(ui.view==='flights'){
        const plan=flightPlans?.plan(parts[1]);
        if(ui.flightPlanId!==(plan?.id||null)){ui.flightEditor=null;ui.flightEditorLeg=null;ui.flightSelectedLeg=null;ui.flightInspect='leg';}
        ui.flightPlanId=plan?.id||null;ui.flightRunId=q.get('run')||null;ui.flightTab=['route','runs','clearances','definition','activity'].includes(q.get('tab'))?q.get('tab'):'route';
        ui.flightMobileDetail=false;
        if(plan&&!inScope(plan)){ui.projectId=plan.projectId;ui.systemId=plan.systemId;}
        if(q.has('detail')){
          const requested=flightPlans?.run(q.get('run'));
          ui.view='flight-detail';ui.diagnosticRunId=requested?.planId===plan?.id?requested.id:null;ui.diagnosticLegId=q.get('leg');ui.diagnosticTab=['overview','logs','health','evidence'].includes(q.get('detail'))?q.get('detail'):'overview';
          ui.diagnosticSearch='';ui.diagnosticSeverity='all';ui.diagnosticComponent='all';ui.diagnosticAttempt=null;
        }
      }
      if(ui.view==='state'&&delivery?.get(parts[1])){const t=delivery.get(parts[1]);ui.nativeSystem=t.id;ui.projectId=t.projectId;ui.systemId=t.systemId;}
      if(ui.view==='artifacts'&&delivery?.artifact(parts[1])){const a=delivery.artifact(parts[1]);ui.artifactId=a.id;ui.artifactOpen=true;ui.projectId=a.projectId;ui.systemId=a.systemId;}
      if(ui.view==='deployments' && store.catalog().some(r=>r.id===parts[1])){
        const m=store.get(parts[1]).meta;
        if(!inScope(m)){ui.projectId=m.projectId;ui.systemId=m.systemId;}
        ui.selected=parts[1];ui.mobileOpen=true;
      }
      if(ui.view==='previews' && previews.list().some(e=>e.id===parts[1])){
        const e=previews.get(parts[1]);
        if(!inScope(e)){ui.projectId=e.projectId;ui.systemId=e.systemId;}
        ui.previewId=parts[1];ui.mobileOpen=true;
        if(e.state==='destroyed')ui.previewFilter='archived';
      }
      if(ui.view==='builds'){
        ui.buildSection=parts[1]==='artifacts'?'artifacts':parts[1]==='provider'?'provider':'runs';
        if(ui.buildSection==='artifacts'){
          const artifact=parts[2]?builds?.artifact(parts[2]):null;
          if(artifact){ui.buildArtifactId=artifact.digest;if(!inScope(artifact)){ui.projectId=artifact.projectId;ui.systemId=artifact.systemId;}ui.mobileOpen=true;}
        }else if(ui.buildSection==='runs'){
          const build=parts[1]?builds?.get(parts[1]):null;
          if(build){ui.buildId=build.id;if(!inScope(build)){ui.projectId=build.projectId;ui.systemId=build.systemId;}ui.mobileOpen=true;}
        }
        ui.buildTab=['overview','logs','artifacts','evidence'].includes(parts[2])?parts[2]:'overview';
      }
      ui.tab=['overview','diagnostics','logs','activity','release'].includes(parts[2])?parts[2]:'overview';
      ui.previewTab=['overview','verification','resources','activity'].includes(parts[2])?parts[2]:'overview';
      normalizeSelection();
    }

    function scopeBar() {
      return `<div class="scope-bar"><button class="scope-picker" data-action="scope-picker" aria-label="Change project and system scope">${icon('layers',17)}<span>${ui.projectId==='all'?'All projects':esc(projectName(ui.projectId))}</span>${ui.systemId!=='all'?`<span class="scope-slash">/</span><strong>${esc(systemName(ui.systemId))}</strong>`:''}${icon('chevron',15)}</button><div class="scope-context"><span>${ui.systemId==='all'?catalog.systems(ui.projectId==='all'?{}:{projectId:ui.projectId}).length+' systems':'System scope'}</span><span class="scope-separator">·</span><span id="scope-preview-count">${environments().filter(active).length} previews</span></div><button class="scope-mcp icon-btn" data-action="mcp" aria-label="Explore scoped MCP tools">${icon('code',19)}</button></div>`;
    }

    function releaseRows() {
      const records=releases().filter(r=>(ui.filter!=='attention'||['fail','inconclusive'].includes(r.decision.verdict))&&(ui.filter!=='watched'||ui.watched.has(r.id))&&(`${r.meta.project} ${r.meta.system} ${r.meta.environment} ${r.meta.changeTitle} ${r.meta.branch}`.toLowerCase().includes(ui.search.toLowerCase())));
      if(!records.length)return `<div class="empty-state">${icon('search',25)}${ui.filter==='watched'?'No watched releases in this scope.':'No matching deployments.'}</div>`;
      return catalog.projects().map(p=>{
        const group=records.filter(r=>r.meta.projectId===p.id);if(!group.length)return '';
        return `<div class="list-label">${esc(p.name)}<span>${group.length}</span></div>${group.map(r=>{
          const roll=r.snapshot.rollout;
          return `<button class="release-row ${r.id===ui.selected?'selected':''} ${r.sourceMode==='stale'?'source-stale':''}" data-action="select-release" data-id="${r.id}" ${r.id===ui.selected?'aria-current="true"':''}><span class="row-title"><strong>${esc(r.meta.system)}</strong><span class="env-label">${cap(r.meta.environment)}</span></span><span class="row-change">${esc(r.meta.changeTitle)}</span><span class="row-state">${status(r.decision.title,r.decision.tone)}<span class="num">${fmt(roll.observed,roll.observed%1?1:0)}%</span></span><span class="row-progress ${r.decision.verdict==='fail'?'failed':r.decision.verdict==='inconclusive'?'unknown':''}">${[10,25,50,100].map(n=>`<span class="${roll.state==='recovered'||roll.desired>n||r.meta.readOnly?'done':roll.desired===n?'current':''}"></span>`).join('')}</span><span class="row-foot"><span class="mono" title="${esc(roll.greenArtifact)}">${esc(String(roll.greenArtifact).startsWith('sha256:')?String(roll.greenArtifact).slice(7,19):roll.greenArtifact)}</span><span>${r.sourceMode==='stale'?`${fmt(r.freshnessSeconds)}s delayed`:r.meta.readOnly?'Verified release':r.sourceMode==='low'?'Low coverage':'Observations flowing'}</span></span></button>`;
        }).join('')}`;
      }).join('');
    }

    function releaseRecord(r) {
      const roll=r.snapshot.rollout, sys=catalog.system(r.meta.systemId);
      if(r.meta.artifactManifest)return buildReleaseRecord(r);
      return `<div class="section-head"><div><h2>Release composition</h2><p>${esc(r.meta.project)} / ${esc(r.meta.system)} · pinned system manifest</p></div>${tag('Pinned','green')}</div>${(sys?.components||[]).map((c,i)=>`<div class="artifact-row">${icon(resourceIcon(c.kind),20)}<span><strong>${esc(c.name)}</strong><p>${esc(c.provider)} · ${esc(c.adapter)} · <span class="mono">${i===0?esc(roll.greenArtifact):`manifest/${esc(c.id)}`}</span></p></span>${tag(i===0?'Changed':'Retained',i===0?'blue':'')}</div>`).join('')}<section class="section"><div class="section-head"><h2>Acceptance & provenance</h2></div>${kv([['Project / system',esc(r.meta.project+' / '+r.meta.system)],['Release ID',`<span class="mono">${esc(r.meta.releaseId)}</span>`],['Repository',`<span class="mono">${esc(sys?.repo)}</span>`],['Root path',`<span class="mono">${esc(sys?.root)}</span>`],['Source branch',esc(r.meta.branch)],['Owner',esc(r.meta.owner)],['Admission evidence',`${esc(roll.admissionEvidence)} · pinned demo receipt`],['Dataset',esc(sys?.dataset?.name||'Approved safe fixture')],['Policy',esc(sys?.policy)],['Current verdict',status(r.decision.title,r.decision.tone)],['Original failure',r.historicalFailure?esc(r.historicalFailure.reasons.join('; ')):'No confirmed release failure recorded']])}</section><div class="section info-box"><strong>Acceptance belongs to this exact composition.</strong> Preview rebuilds create new generations. They do not overwrite the evidence that admitted this release.</div><div class="release-links">${button('System composition','open-system','quiet',`data-id="${esc(r.meta.systemId)}"`,'layers')}${button('System previews','system-previews','quiet',`data-id="${esc(r.meta.systemId)}"`,'branch')}${r.meta.systemId==='checkout'?'<a class="button quiet" href="workbench.html#artifacts">Checkout artifact lab</a>':''}</div>`;
    }

    function buildReleaseRecord(r) {
      const m=r.meta.artifactManifest,v=r.meta.verificationReceipt,roll=r.snapshot.rollout;
      const digest=value=>`<span class="mono" style="overflow-wrap:anywhere">${esc(value)}</span>`;
      return `<div class="section-head"><div><h2>Release composition</h2><p>${esc(r.meta.project)} / ${esc(r.meta.system)} · ${m.artifacts.length} immutable outputs</p></div>${tag('Built once','green')}</div>${m.artifacts.map(a=>`<div class="artifact-row">${icon('box',20)}<span><strong>${esc(a.name||a.targetId)}</strong><p>${esc(a.kind)} · ${esc(a.targetId)}</p>${digest(a.digest)}</span>${tag('Pinned','green')}</div>`).join('')}<section class="section"><div class="section-head"><div><h2>Build provenance</h2><p>The same outputs are promoted between environments</p></div>${button('Open build','build-open','quiet',`data-id="${esc(m.buildId)}"`,'code')}</div>${kv([['Build',esc(m.buildId)],['Composition',digest(m.digest)],['Repository',esc(m.repository)],['Monorepo root',esc(m.root)],['Source revision',digest(m.revision)],['Source ref',esc(m.ref)],['Environment',esc(r.meta.environment)],['Owner',esc(r.meta.owner)],['Previous Blue artifact',digest(roll.blueArtifact)]])}</section><section class="section"><div class="section-head"><h2>Admission evidence</h2>${status('Verify accepted','green')}</div>${kv([['Receipt',esc(v.id)],['Subject composition',digest(v.subjectDigest)],['Policy',esc(v.policyVersion)],['Artifact bindings',String(v.artifactDigests.length)+' exact digests'],['Current rollout',status(r.decision.title,r.decision.tone)]])}<div class="section info-box">The Verify receipt admitted this exact composition. Each exposure stage still collects its own fresh traffic, health, and coverage evidence. Promotion reuses these outputs without another build.</div></section><div class="release-links">${button('System composition','open-system','quiet',`data-id="${esc(r.meta.systemId)}"`,'layers')}${button('System previews','system-previews','quiet',`data-id="${esc(r.meta.systemId)}"`,'branch')}</div>`;
    }

    function previewBuildProvenance(e) {
      if(!e.artifactManifest)return e.buildHistory?.length?'<section class="section info-box amber">This generation uses a different local rehearsal artifact. The earlier build composition is retained in preview history and does not describe the current outputs.</section>':'';
      const m=e.artifactManifest;
      return `<section class="section"><div class="section-head"><div><h2>Built composition</h2><p>${esc(m.repository)} / ${esc(m.root)}</p></div>${button('Open build','build-open','quiet',`data-id="${esc(m.buildId)}"`,'code')}</div>${kv([['Build',esc(m.buildId)],['Source revision',`<span class="mono" style="overflow-wrap:anywhere">${esc(m.revision)}</span>`],['Immutable outputs',String(m.artifacts.length)],['Build Verify receipt',esc(e.buildVerification?.id||'Not requested')],['Build Verify status',esc(cap(e.buildVerification?.status||'pending'))]])}<div class="info-box">This preview reuses the existing artifacts. Its resource generation, data copy, and environment verification are tracked independently from the build receipt.</div></section>`;
    }

    function visiblePreviews() {
      return environments().filter(e=>ui.previewFilter==='archived'?e.state==='destroyed':ui.previewFilter==='suspended'?e.state==='suspended':ui.previewFilter==='attention'?previewAttention(e):e.state!=='destroyed').filter(e=>`${e.name} ${e.branch} ${systemName(e.systemId)} ${projectName(e.projectId)} ${e.owner}`.toLowerCase().includes(ui.previewSearch.toLowerCase()));
    }
    function reconcilePreviews() {
      const visible=visiblePreviews();
      if(!visible.some(e=>e.id===ui.previewId))ui.previewId=visible[0]?.id||null;
    }
    function previewDetailShell(e=currentPreview()) {
      return e&&inScope(e)?previewHeader(e)+`<div class="detail-scroll" id="preview-scroll"><div class="detail-content" id="preview-detail">${previewContent(e)}</div></div><footer class="action-bar" id="preview-actions">${previewActions(e)}</footer>`:empty('No previews in this view','Change the filter or create an isolated branch for this system.');
    }

    function previewRows() {
      const items=visiblePreviews();
      if(!items.length)return `<div class="empty-state">${icon('branch',25)}No previews match this view.<p class="small">Create an isolated system from staging or beta.</p></div>`;
      return catalog.projects().map(p=>{
        const group=items.filter(e=>e.projectId===p.id);if(!group.length)return '';
        return `<div class="list-label">${esc(p.name)}<span>${group.length}</span></div>${group.map(e=>`<button class="release-row preview-row ${e.id===ui.previewId?'selected':''}" data-action="select-preview" data-id="${esc(e.id)}" ${e.id===ui.previewId?'aria-current="true"':''}><span class="row-title"><strong>${esc(e.name)}</strong><span class="env-label">${esc(systemName(e.systemId))}</span></span><span class="row-change branch-line">${icon('branch',13)}${esc(e.branch)}</span><span class="row-state">${status(e.activity==='verifying'?'Ready':e.activity?cap(e.activity):cap(e.state),tone(e.state),e.activity?'activity':e.state==='destroyed'?'box':undefined)}<span class="preview-generation">g${e.generation}</span></span>${previewProgress(e)}<span class="row-state preview-verdict">${status(verdictLabel(e.verification.status),tone(e.verification.status),e.verification.status==='passed'?'check':undefined)}<span class="num">${e.verification.passed}/${e.verification.total}</span></span><span class="row-foot"><span class="${active(e)&&e.remainingSeconds<3600?'ttl-warning':''}">${e.state==='destroyed'?'Receipt retained':ttl(e.remainingSeconds)}</span><span>${esc(e.owner.split(' ')[0])}</span></span></button>`).join('')}`;
      }).join('');
    }

    function previewWorkspace() {
      reconcilePreviews();
      const e=currentPreview(), valid=e && inScope(e), count=environments().filter(e=>e.state!=='destroyed').length;
      return `<div class="deployments-layout environments-layout ${ui.mobileOpen?'mobile-open':''}"><aside class="release-list" aria-label="Preview environments"><div class="list-heading"><div><h1>Previews</h1><span class="count" id="preview-list-count">${count}</span></div><p>Whole systems. Isolated branches.</p></div><div class="list-create">${button('Create preview','create-preview','primary wide','','plus')}</div><label class="search-box">${icon('search',17)}<input id="preview-search" type="search" placeholder="Branch, system, owner…" aria-label="Find preview environments" value="${esc(ui.previewSearch)}"></label><div class="list-filters preview-filters" aria-label="Preview filters">${[['active','Active'],['attention','Attention'],['suspended','Paused'],['archived','Archive']].map(([id,label])=>`<button class="filter ${ui.previewFilter===id?'active':''}" data-action="preview-filter" data-id="${id}" aria-pressed="${ui.previewFilter===id}">${label}</button>`).join('')}</div><div class="release-rows" id="preview-rows">${previewRows()}</div><div class="list-footer">${icon('lock',17)}<span>Isolated data · automatic expiry</span></div></aside><section class="release-detail" id="preview-detail-shell" aria-label="Selected preview environment">${previewDetailShell(e)}</section></div>`;
    }

    function previewHeader(e) {
      return `<header class="detail-header preview-header"><button class="mobile-back" data-action="back-list">${icon('chevronRight',12)} Previews</button><div class="detail-title-row"><div class="detail-identity"><h1>${esc(e.name)}</h1><span class="env-label">${esc(systemName(e.systemId))}</span></div><div class="detail-title-actions"><button class="icon-btn" data-action="preview-manage" aria-label="Manage this preview">${icon('menu',18)}</button></div></div><div class="release-subtitle"><span>${esc(projectName(e.projectId))}</span><span class="separator">·</span><span class="mono">${esc(e.branch)}</span></div><nav class="detail-tabs" aria-label="Preview environment details">${[['overview','Overview'],['verification','Verification'],['resources','Data & resources'],['activity','Activity']].map(([id,label])=>`<button data-action="preview-tab" data-id="${id}" class="${ui.previewTab===id?'active':''}" ${ui.previewTab===id?'aria-current="page"':''}>${label}</button>`).join('')}</nav></header>`;
    }

    function previewActions(e) {
      let primary;
      if(e.capabilities.canResume)primary=button('Resume environment','preview-command','primary','data-id="resume"','play');
      else if(e.capabilities.canVerify)primary=button(e.verification.status==='failed'?'Retry verification':'Run verification','preview-command','primary','data-id="verify"','verify');
      else if(e.state==='destroyed')primary=button('Create new preview','create-preview','primary','','plus');
      else primary=button(e.activity?cap(e.activity)+'…':'Teardown in progress','noop','','disabled','activity');
      return `<span class="action-hint">${e.state==='destroyed'?'Resources removed; evidence retained.':e.activity?`${cap(e.activity)} · ${Math.round(e.progress)}%`:e.state==='suspended'?'Resume creates fresh verification.':'Lifecycle and evidence are evaluated separately.'}</span><div class="action-buttons">${button('Manage','preview-manage','quiet','','menu')}${primary}</div>`;
    }

    function previewContent(e) {
      return ui.previewTab==='verification'?verification(e):ui.previewTab==='resources'?resources(e):ui.previewTab==='activity'?previewActivity(e):previewOverview(e);
    }

    function previewOverview(e) {
      const sys=catalog.system(e.systemId), running=Boolean(e.activity), gone=e.state==='destroyed', v=e.verification;
      const headline=e.activity==='verifying'?'Checking the complete system':e.activity==='provisioning'?'Bringing the branch online':e.activity==='rebuilding'?'Applying a new system generation':e.activity==='resuming'?'Restoring isolated resources':gone?'Environment archived':e.state==='destroying'?'Tearing down isolated resources':e.state==='suspended'?'Environment suspended':v.status==='failed'?'Ready, with verification failures':v.status==='passed'?'Ready for review':'Ready, awaiting verification';
      return `<div class="decision"><div class="decision-symbol ${tone(gone?'suspended':v.status==='failed'?'failed':e.state)} ${running?'pending':''}">${icon(gone?'box':running?'activity':e.state==='suspended'?'pause':'branch',21)}</div><div class="decision-copy"><div class="decision-kicker">${esc(systemName(e.systemId))} · generation ${e.generation}</div><h2>${headline}</h2><p>${gone?'Compute and isolated data have been removed. Verification receipts and lifecycle history remain available.':e.state==='suspended'?'Compute is stopped. Retained data stays isolated, and the expiry clock continues.':e.activity==='verifying'?`Exercising ${v.total} scenarios across application, data and async boundaries. Acceptance is tied to this artifact and dataset.`:v.status==='failed'?'The branch is available for diagnostics. Failed assertions block acceptance of this generation.':'A complete system branch from '+esc(e.base)+', with isolated resources and an approved data policy.'}</p></div></div><div class="preview-state-line">${status(cap(e.state),tone(e.state))}${status(verdictLabel(v.status),tone(v.status))}<span class="ttl-pill ${active(e)&&e.remainingSeconds<3600?'expiring':''}">${icon('clock',14)}${gone?'Archived':ttl(e.remainingSeconds)}</span></div>${running||e.state==='destroying'?`<div class="operation-progress"><div><span>${cap(e.activity||e.state)}</span><span class="num">${Math.round(e.progress)}%</span></div><div class="operation-track"><span style="width:${Math.max(2,e.progress)}%"></span></div></div>`:''}<div class="environment-facts"><div><span>Base environment</span><strong>${esc(e.base)}</strong></div><div><span>Artifact</span><strong class="mono">${esc(e.artifact)}</strong></div><div><span>Resources</span><strong>${e.resources.filter(r=>r.status==='ready').length} / ${e.resources.length} ready</strong></div><div><span>Daily estimate</span><strong>${gone?'$0.00':`$${Number(e.costPerDay).toFixed(2)}`}</strong></div></div><section class="section"><div class="section-head"><div><h2>System boundary</h2><p>${running?'Live simulated activity':'Declared dependency graph'} · ${esc(sys?.adapters.join(' · ')||'')}</p></div>${tag('Isolated','blue')}</div>${systemGraph(sys,e)}<div class="map-legend"><span><i class="legend-node"></i>Isolated resource</span><span><i class="legend-edge"></i>Declared dependency</span>${running?'<span class="blue">Activity is simulated</span>':''}</div></section><section class="section"><div class="section-head"><h2>Verification</h2><button class="text-button" data-action="preview-tab" data-id="verification">Inspect evidence ${icon('chevronRight',14)}</button></div><div class="verification-strip"><div><strong class="num">${v.passed}<small> / ${v.total}</small></strong><span>${v.status==='invalidated'?'last run · historical':'scenarios passed'}</span></div><div class="verification-strip-main">${previewProgress(e)}<span>${fmt(v.assertions)} assertions · ${esc(v.runId||'Run pending')} · g${v.generation}</span></div></div>${v.status==='invalidated'?'<div class="info-box amber">This environment changed. The retained run is historical; fresh verification is required before acceptance.</div>':''}</section><section class="section"><div class="section-head"><h2>Data branch</h2><button class="text-button" data-action="preview-tab" data-id="resources">View lineage</button></div><div class="data-branch-card">${icon('database',23)}<div><strong>${esc(e.dataset.name)}</strong><p>${esc(e.dataset.source)} → ${esc(e.dataset.mode)} → isolated generation ${e.dataset.generation}</p></div>${status(e.dataset.validated?'Validated':'Validating',e.dataset.validated?'green':'blue',e.dataset.validated?'shield':'clock')}</div></section>${previewBuildProvenance(e)}<p class="simulation-footnote">Interactive simulation. No cloud resources are provisioned; estimates and evidence are illustrative. ${e.persistence==='browser_local'?'Preview changes are saved in this browser.':'Storage is unavailable; changes last for this session.'} TTL follows the demo clock, including while suspended.</p>`;
    }

    function systemGraph(sys,e=null) {
      if(!sys?.components?.length)return '<div class="info-box">Register components to describe this system boundary.</div>';
      const cols=window.innerWidth<1100?2:3, nodes=sys.components, rows=Math.ceil(nodes.length/cols), gap=28, height=rows*88-gap;
      const positions=new Map(nodes.map((n,i)=>[n.id,{x:((i%cols)+.5)*1000/cols,y:Math.floor(i/cols)*88+30}]));
      const edges=(sys.dependencies||[]).filter(d=>positions.has(d.from)&&positions.has(d.to));
      const live=!!e?.activity && !ui.paused;
      return `<div class="system-map ${live?'is-running':''}" style="--map-cols:${cols}"><svg class="map-connections" viewBox="0 0 1000 ${height}" preserveAspectRatio="none" aria-hidden="true">${edges.map(d=>{const a=positions.get(d.from),b=positions.get(d.to);return `<path d="M${a.x},${a.y} C${a.x},${(a.y+b.y)/2+25} ${b.x},${(a.y+b.y)/2-25} ${b.x},${b.y}"/>`;}).join('')}</svg>${nodes.map(c=>{const resource=e?.resources.find(r=>r.componentId===c.id||r.name===c.name), state=resource?.status||(e?'pending':'declared');return `<button class="map-node ${live?'has-activity':''} ${state==='removed'||state==='destroyed'||state==='deleted'?'removed':''}" data-action="system-resource" data-id="${esc(c.id)}" data-system="${esc(sys.id)}" ${e?`data-env="${esc(e.id)}"`:''}>${icon(resourceIcon(c.kind),17)}<span><strong>${esc(c.name)}</strong><small>${esc(c.provider)}</small></span><i class="node-state ${esc(state)}" title="${esc(state)}"></i></button>`;}).join('')}</div>`;
    }

    function verification(e) {
      const v=e.verification, valid=v.generation===e.generation&&v.artifact===e.artifact&&v.datasetId===e.dataset.id;
      return `<div class="section-head"><div><h2>System verification</h2><p>Actual boundaries represented in the simulation</p></div>${status(verdictLabel(v.status),tone(v.status))}</div><div class="evidence-binding"><span>${icon('box',15)}<b class="mono">${esc(v.artifact)}</b></span><span>${icon('database',15)}<b class="mono">${esc(v.datasetId)}</b></span><span>Generation <b>${v.generation}</b></span></div>${!valid||v.status==='invalidated'?'<div class="info-box amber">The environment or its composition changed. Retained evidence is historical and cannot establish current acceptance.</div>':''}<div class="verification-strip"><div><strong class="num">${v.passed}<small> / ${v.total}</small></strong><span>${v.status==='invalidated'?'last run · historical':'scenarios passed'}</span></div><div class="verification-strip-main">${previewProgress(e)}<span>${fmt(v.assertions)} assertions · ${esc(v.runId||'Run pending')}</span></div></div><div class="scenario-list">${v.scenarios.map(s=>`<button class="scenario scenario-button ${esc(s.status)}" data-action="preview-scenario" data-id="${esc(s.id)}">${icon(s.status==='passed'?'circleCheck':s.status==='failed'?'warning':s.status==='running'?'refresh':'circle',18)}<span><strong>${esc(s.name)}</strong><span class="scenario-evidence">${esc(typeof s.evidence==='string'?s.evidence:JSON.stringify(s.evidence))}</span>${s.status==='running'?`<span class="scenario-progress"><span style="width:${s.progress}%"></span></span>`:''}</span>${tag(cap(s.status),tone(s.status))}</button>`).join('')}</div><div class="verification-options">${button('Run fixed candidate','preview-command','quiet',`data-id="verify-fixed" ${e.capabilities.canVerify?'':'disabled'}`,'play')}${button('Test broken candidate','preview-command','quiet',`data-id="verify-broken" ${e.capabilities.canVerify?'':'disabled'}`,'bolt')}</div><p class="small">The broken candidate fails an application invariant. Rerunning with a fixed candidate retains the failed receipt.</p><section class="section"><div class="section-head"><h2>Retained runs</h2>${tag(e.history.length+' receipts')}</div>${e.history.length?e.history.slice(0,8).map((h,i)=>`<button class="receipt-row" data-action="preview-receipt" data-id="${i}"><span><strong class="mono">${esc(h.runId)}</strong><small>g${h.generation} · ${esc(h.artifact)}</small></span>${status(cap(h.status),tone(h.status))}${icon('chevronRight',14)}</button>`).join(''):'<div class="info-box">Completed and superseded runs will appear here with their original artifact, dataset and generation.</div>'}</section>`;
    }

    function resources(e) {
      const d=e.dataset;
      return `<div class="section-head"><div><h2>Production-shaped, isolated data</h2><p>Lineage and policy travel with each branch</p></div>${tag(d.validated?'Validated':'Validating',d.validated?'green':'blue')}</div><div class="data-lineage"><div>${icon('database',21)}<span>Approved baseline</span><strong>${esc(d.source)}</strong></div>${icon('chevronRight',17)}<div>${icon('shield',21)}<span>Transform</span><strong>${esc(d.mode)}</strong></div>${icon('chevronRight',17)}<div>${icon('branch',21)}<span>Isolated branch</span><strong>${esc(d.name)}</strong></div></div>${kv([['Policy',esc(d.policy)],['Dataset ID',`<span class="mono">${esc(d.id)}</span>`],['Data generation',String(d.generation)],['Shape',`${fmt(d.rows)} rows · ${fmt(d.objects)} objects`],['Parent environment',esc(e.forkedFrom||e.parentId||'Approved '+e.base+' baseline')],['Expiry',date(e.expiresAt)+' ET · demo clock'],['Access boundary','Environment-scoped identities and resource bindings'],['Side effects','Sandbox destinations; no production payments or email']])}<div class="section info-box"><strong>Shape without production identities.</strong> The proposed data pipeline preserves joins and workload distributions, masks sensitive fields consistently, sanitizes object content, and validates the result before a branch is admitted. This demo materializes fixtures; it does not assert native branching support for any database.</div><section class="section"><div class="section-head"><h2>Isolated resources</h2>${tag(e.resources.length+' resources')}</div>${e.resources.map(r=>`<div class="resource-row">${icon(resourceIcon(r.kind),19)}<div><strong>${esc(r.name)}</strong><p>${esc(r.provider)} · ${esc(r.kind)}</p><span class="mono">${esc(r.id)}</span></div><span>${status(cap(r.status),tone(r.status))}<small>${r.isolated?'Environment owned':'Shared dependency'}</small></span></div>`).join('')}</section><div class="release-links">${button('Refresh safe dataset','preview-review','quiet',`data-id="refresh-data" ${e.capabilities.canRefreshData?'':'disabled'}`,'database')}${button('Fork this environment','preview-review','quiet',`data-id="fork" ${e.capabilities.canFork?'':'disabled'}`,'branch')}</div><p class="simulation-footnote">Data refresh changes the dataset binding and invalidates previous verification. Daily costs are estimates, not billing data.</p>`;
    }

    function previewActivity(e) {
      return `<div class="section-head"><div><h2>Environment activity</h2><p>Commands, resource observations and verification receipts</p></div>${tag('Demo time · ET')}</div><div class="preview-event-list">${e.events.slice(0,60).map(event=>`<div class="preview-event"><time>${time(event.time)}</time><i class="event-dot ${esc(event.tone||'blue')}"></i><div><strong>${esc(event.title)}</strong><p>${esc(event.detail)}</p><span class="mono">${esc(event.type)}</span></div></div>`).join('')}</div>`;
    }

    function conditions() {
      const releaseItems=releases().filter(r=>['fail','inconclusive'].includes(r.decision.verdict)).map(r=>({key:`release:${r.id}:${r.decision.verdict}:${r.sourceMode}`,kind:'release',id:r.id,record:r,title:r.decision.title,reason:r.decision.reason,tone:r.decision.tone,projectId:r.meta.projectId,systemId:r.meta.systemId,label:cap(r.meta.environment),owner:r.meta.owner}));
      const previewItems=environments().filter(previewAttention).map(e=>({key:`preview:${e.id}:${e.generation}:${e.verification.status}:${e.remainingSeconds<3600?'expiry':''}`,kind:'preview',id:e.id,record:e,title:e.verification.status==='failed'?'Preview verification failed':e.remainingSeconds<3600?'Preview expires soon':'Preview needs fresh verification',reason:e.verification.status==='failed'?`${e.name} is running, but failed assertions block acceptance of generation ${e.generation}.`:e.remainingSeconds<3600?`${e.name} has ${ttl(e.remainingSeconds)}. Extend its lifetime or let isolated resources be removed.`:`${e.name} changed. The old receipt does not qualify the current artifact and dataset.`,tone:e.verification.status==='failed'?'red':'amber',projectId:e.projectId,systemId:e.systemId,label:e.name,owner:e.owner}));
      return [...releaseItems,...previewItems];
    }

    function inboxContent() {
      const items=conditions();
      return `${items.length?items.map(item=>`<article class="inbox-item">${icon(item.kind==='preview'?'branch':item.tone==='red'?'warning':'clock',23)}<div class="inbox-body"><div class="section-head"><h2>${esc(item.title)}</h2>${ui.reviewed.has(item.key)?tag('Reviewed'):tag('Needs attention',item.tone)}</div><p>${esc(item.reason)}</p><div class="inbox-meta"><span>${esc(projectName(item.projectId))} / ${esc(systemName(item.systemId))}</span><span>${esc(item.label)}</span><span>${esc(item.owner)}</span></div><div class="inbox-actions">${button(item.kind==='preview'?'Open environment':'Open release',item.kind==='preview'?'select-preview':'select-release','',`data-id="${esc(item.id)}"`,item.kind==='preview'?'branch':'release')}${button(ui.reviewed.has(item.key)?'Reviewed':'Mark reviewed','review','quiet',`data-id="${esc(item.key)}" ${ui.reviewed.has(item.key)?'disabled':''}`,'check')}</div></div></article>`).join(''):`<div class="empty-state">${icon('circleCheck',30)}No unresolved conditions in this scope.</div>`}<section class="section"><div class="info-box">Acknowledgement is saved in this browser. It does not change a deployment gate, verification verdict, or environment expiry.</div></section>`;
    }

    function systemsWorkspace() {
      return `<div class="standalone fleet-workspace"><header class="standalone-head"><div><div class="eyebrow">Acme workspace</div><h1>${ui.systemId!=='all'?esc(systemName(ui.systemId)):ui.projectId!=='all'?esc(projectName(ui.projectId)):'Systems & projects'}</h1><p>${ui.systemId!=='all'?'One declared system, across every environment.':'A shared view of delivery, verification and the branches behind them.'}</p></div><div class="header-action-group">${button('Register system','register-system','quiet','','plus')}${button('Create preview','create-preview','quiet','','branch')}${button('New build','build-new','primary',`data-system="${esc(ui.systemId!=='all'?ui.systemId:catalog.systems(ui.projectId==='all'?{}:{projectId:ui.projectId})[0]?.id||'checkout')}"`,'code')}</div></header><section class="platform-feature"><div><span class="eyebrow">Full platform reference</span><h2>Hiring, from candidate hub to production.</h2><p>Explore shared availability, interviews, Worker and DO boundaries, and the evidence behind a complete system release.</p></div><div><a class="button primary" href="system.html?system=hiring-platform&environment=preview-mr42&release=hire-r42">Open hiring platform</a><a class="button quiet" href="architecture.html">Architecture · 10 diagrams</a></div></section><div id="fleet-live">${systemsContent()}</div></div>`;
    }

    function systemsContent() {
      const rs=releases(), es=environments(), activeEnvs=es.filter(active), issues=conditions(), systems=catalog.systems(ui.projectId==='all'?{}:{projectId:ui.projectId}).filter(s=>ui.systemId==='all'||s.id===ui.systemId);
      const running=rs.filter(r=>!['stable','recovered'].includes(r.decision.phase)).length;
      return `<div class="fleet-summary"><button data-action="fleet-destination" data-id="deployments"><span>Active deployments</span><strong>${running}<small> / ${rs.length} total</small></strong><span class="summary-detail">${rs.filter(r=>r.decision.verdict==='pass').length} passing · ${rs.filter(r=>r.decision.verdict==='inconclusive').length} unknown</span></button><button data-action="fleet-destination" data-id="previews"><span>Preview environments</span><strong>${activeEnvs.length}<small> active</small></strong><span class="summary-detail">${activeEnvs.filter(e=>e.activity).length} in motion · ${activeEnvs.filter(e=>e.state==='suspended').length} suspended</span></button><button data-action="fleet-destination" data-id="inbox" class="${issues.length?'has-issues':''}"><span>Needs attention</span><strong>${issues.length}<small> conditions</small></strong><span class="summary-detail">${activeEnvs.filter(e=>e.verification.status==='failed').length} failed previews · ${activeEnvs.filter(e=>e.remainingSeconds<3600).length} expiring</span></button></div>${ui.systemId!=='all'?systemDetails(catalog.system(ui.systemId),rs,es):`<div class="directory-toolbar"><div><h2>Project directory</h2><span class="small">${ui.projectId==='all'?catalog.projects().length:1} projects · ${systems.length} systems</span></div>${button('New project','register-project','quiet','','plus')}</div>${catalog.projects().filter(p=>ui.projectId==='all'||p.id===ui.projectId).map(p=>{
        const group=systems.filter(s=>s.projectId===p.id);return `<section class="project-group"><header><button data-action="scope-project" data-id="${esc(p.id)}"><span class="project-mark">${esc(p.name.slice(0,1))}</span><span><strong>${esc(p.name)}</strong><small>${esc(p.description||'Project workspace')}</small></span>${icon('chevronRight',16)}</button><span class="project-total">${group.length} systems</span></header><div class="system-table-head"><span>System / ownership</span><span>Deployment</span><span>Previews</span></div>${group.length?group.map(s=>systemRow(s,rs.filter(r=>r.meta.systemId===s.id),es.filter(e=>e.systemId===s.id))).join(''):`<div class="project-empty"><span>No systems registered yet.</span>${button('Register first system','register-system','quiet',`data-project="${esc(p.id)}"`,'plus')}</div>`}</section>`;
      }).join('')}<section class="fleet-footer"><span>${icon('lock',16)}Demo workspace · ${catalog.persistenceAvailable&&previews.storageAvailable?'saved in this browser':'session storage only'}</span><button class="text-button" data-action="mcp">${icon('code',17)}Explore scoped MCP tools</button></section>`}`;
    }

    function systemRow(s,rs,es) {
      const release=rs.find(r=>r.decision.verdict==='fail')||rs.find(r=>r.decision.verdict==='inconclusive')||rs.find(r=>!r.meta.readOnly)||rs[0], envs=es.filter(active), checks=release?.checks.filter(m=>m.status==='pass').length||0;
      return `<div class="system-directory-row"><button class="system-name-cell" data-action="open-system" data-id="${esc(s.id)}"><span class="system-glyph">${icon(resourceIcon(s.components?.[0]?.kind||'api'),20)}</span><span><strong>${esc(s.name)}</strong><small>${esc(s.owner)} · ${esc(s.root)}</small><span class="adapter-summary">${esc(s.adapters.join(' · '))}</span></span></button>${release?`<button class="system-release-cell" data-action="select-release" data-id="${esc(release.id)}"><span>${status(release.decision.title,release.decision.tone)}</span><span class="mini-allocation"><i style="width:${release.snapshot.rollout.observed}%" class="${release.decision.tone}"></i></span><small>${cap(release.meta.environment)} · ${fmt(release.snapshot.rollout.observed,0)}% observed · ${checks}/4 signals</small></button>`:'<div class="system-release-cell"><span class="small">No deployments yet</span></div>'}<button class="system-preview-cell" data-action="system-previews" data-id="${esc(s.id)}"><strong>${envs.length}<small> active</small></strong><span>${envs.some(e=>e.verification.status==='failed')?status('Verification failed','red'):envs.some(e=>e.activity)?status('Activity in progress','blue'):envs.some(e=>e.state==='ready')?status('Branches available','green'):envs.length&&envs.every(e=>e.state==='suspended')?status('All previews suspended','amber'):envs.length?status('Resources unavailable','amber'):status('Create first branch','blue')}</span><small>${envs.filter(e=>e.verification.status==='passed').length} verified · ${envs.filter(e=>e.state==='suspended').length} suspended</small></button></div>`;
    }

    function systemDetails(s,rs,es) {
      if(!s)return '';
      return `<div class="system-focus-grid"><section><div class="section-head"><div><h2>System composition</h2><p>${esc(s.description)}</p></div>${tag(s.components.length+' components')}</div>${systemGraph(s)}<section class="section"><div class="section-head"><h2>Environment branches</h2><button class="text-button" data-action="system-previews" data-id="${esc(s.id)}">Manage previews</button></div>${es.filter(active).length?es.filter(active).map(e=>`<button class="environment-line" data-action="select-preview" data-id="${esc(e.id)}">${icon('branch',18)}<span><strong>${esc(e.name)}</strong><small>${esc(e.branch)} · ${ttl(e.remainingSeconds)}</small></span>${status(verdictLabel(e.verification.status),tone(e.verification.status))}</button>`).join(''):empty('Your first system branch','Start from staging with sanitized or synthetic data.')}</section><section class="section"><div class="section-head"><h2>Deployments</h2></div>${rs.length?rs.map(r=>`<button class="environment-line" data-action="select-release" data-id="${esc(r.id)}">${icon('release',18)}<span><strong>${cap(r.meta.environment)}</strong><small>${esc(r.meta.changeTitle)}</small></span>${status(r.decision.title,r.decision.tone)}</button>`).join(''):'<div class="info-box">No release records in this system. Preview creation is available independently.</div>'}</section></section><aside><div class="section-head"><h2>System contract</h2></div>${kv([['Project',esc(projectName(s.projectId))],['Owner',esc(s.owner)],['Repository',`<span class="mono">${esc(s.repo)}</span>`],['Monorepo root',`<span class="mono">${esc(s.root)}</span>`],['Adapters',esc(s.adapters.join(' · '))],['Policy',esc(s.policy)],['Business outcome',esc(s.journey)],['Safe baseline',esc(s.dataset.name)]])}<div class="section info-box">Each system owns its artifact composition, dependency graph, safe-data policy and rollout evidence. Project scope organizes systems without merging their gates.</div>${button('Build this system','build-new','primary wide system-create',`data-system="${esc(s.id)}"`,'code')}${button('Create system preview','create-preview','quiet wide system-create','','branch')}${s.id==='checkout'?'<a class="button quiet wide system-create" href="workbench.html#overview">Open detailed Checkout lab</a>':''}</aside></div>`;
    }

    function scopeOptions() {
      const q=ui.scopeSearch.toLowerCase();
      return `<button class="scope-option ${ui.projectId==='all'?'selected':''}" data-action="scope-all">${icon('layers',19)}<span><strong>All projects</strong><small>${catalog.projects().length} projects · ${catalog.systems().length} systems</small></span>${ui.projectId==='all'?icon('check',17):''}</button>${catalog.projects().map(p=>{
        const ss=catalog.systems({projectId:p.id}).filter(s=>`${p.name} ${s.name} ${s.repo}`.toLowerCase().includes(q));
        if(!ss.length&&!p.name.toLowerCase().includes(q))return '';
        return `<div class="scope-group"><button class="scope-option project-scope-option" data-action="scope-project" data-id="${esc(p.id)}"><span class="project-mark">${esc(p.name[0])}</span><span><strong>${esc(p.name)}</strong><small>All systems in this project</small></span>${ui.projectId===p.id&&ui.systemId==='all'?icon('check',17):icon('chevronRight',16)}</button>${ss.map(s=>`<button class="scope-option nested ${ui.systemId===s.id?'selected':''}" data-action="scope-system" data-id="${esc(s.id)}">${icon('branch',16)}<span><strong>${esc(s.name)}</strong><small>${esc(s.repo)} / ${esc(s.root)}</small></span>${ui.systemId===s.id?icon('check',17):''}</button>`).join('')}</div>`;
      }).join('')}`;
    }

    const formInput=(name,label,value,placeholder='',required=true)=>`<label class="form-field" for="field-${name}"><span>${label}</span><input id="field-${name}" name="${name}" value="${esc(value)}" placeholder="${esc(placeholder)}" ${required?'required':''} maxlength="160" autocomplete="off"></label>`;
    const formSelect=(name,label,options,current)=>`<label class="form-field" for="field-${name}"><span>${label}</span><select id="field-${name}" name="${name}">${options.map(([v,t])=>`<option value="${esc(v)}" ${v===String(current)?'selected':''}>${esc(t)}</option>`).join('')}</select></label>`;

    function beginCreate() {
      const p=ui.projectId==='all'?catalog.projects()[0]?.id:ui.projectId, sys=ui.systemId==='all'?catalog.systems({projectId:p})[0]:catalog.system(ui.systemId);
      if(!sys){openModal('register-system',{projectId:p});return;}
      ui.wizard={step:1,projectId:p,systemId:sys.id,name:'',branch:'',base:'staging',datasetPolicy:sys.dataset.policy.startsWith('synthetic-only')?'synthetic':'sanitized',ttlHours:24,owner:sys.owner,error:''};
      openModal('create-preview');
    }

    function createModal() {
      const w=ui.wizard,sys=catalog.system(w.systemId);
      let body=`<div class="wizard-steps" aria-label="Preview creation progress">${['System & source','Data & lifetime','Review'].map((label,i)=>`<span class="${w.step===i+1?'current':w.step>i+1?'done':''}"><b>${w.step>i+1?'✓':i+1}</b>${label}</span>`).join('')}</div><form id="preview-form" novalidate>`;
      if(w.step===1)body+=`<p class="form-intro">Create a full-system branch. Every resource belongs to one project and one system.</p><div class="form-grid">${formSelect('projectId','Project',catalog.projects().map(p=>[p.id,p.name]),w.projectId)}${formSelect('systemId','System',catalog.systems({projectId:w.projectId}).map(s=>[s.id,s.name]),w.systemId)}${formInput('name','Environment name',w.name,'e.g. PR-156 · checkout retry')}${formInput('branch','Source branch',w.branch,'feat/checkout-retry')}${formSelect('base','Branch from',[['staging','Staging baseline'],['beta','Beta baseline']],w.base)}${formInput('owner','Owner',w.owner,'Team or person')}</div><div class="info-box">${icon('code',16)}<strong>${esc(sys?.repo)}</strong><br>Monorepo scope: <span class="mono">${esc(sys?.root)}</span>. Shared dependencies remain part of the pinned composition.</div>`;
      if(w.step===2)body+=`<p class="form-intro">Choose the data contract and automatic expiry for this branch.</p><div class="dataset-options">${[['sanitized','Production-shaped','Consistent masking, preserved relationships and sanitized objects.'],['synthetic','Synthetic baseline','Generated boundary cases with no production-derived records.']].map(([v,label,desc])=>`<label class="dataset-option ${w.datasetPolicy===v?'selected':''}"><input type="radio" name="datasetPolicy" value="${v}" ${v==='sanitized'&&sys?.dataset.policy.startsWith('synthetic-only')?'disabled':''} ${w.datasetPolicy===v?'checked':''}><span><strong>${label}</strong><small>${v==='sanitized'&&sys?.dataset.policy.startsWith('synthetic-only')?'No production-shaped baseline is configured for this system.':desc}</small></span>${icon(v==='sanitized'?'database':'shield',20)}</label>`).join('')}</div><div class="form-grid">${formSelect('ttlHours','Automatic expiry',[['4','4 hours'],['8','8 hours'],['24','24 hours'],['48','48 hours'],['72','72 hours']],w.ttlHours)}<div class="form-field"><span>Approved source</span><div class="form-readout">${esc(sys?.dataset.source)}</div></div></div><div class="info-box">The dataset must pass validation before verification begins. Outbound side effects use sandbox destinations, and production credentials are excluded.</div>`;
      if(w.step===3)body+=`<p class="form-intro">Review the isolated system that will be created in this browser's simulation.</p>${kv([['Project / system',esc(projectName(w.projectId)+' / '+systemName(w.systemId))],['Environment',esc(w.name)],['Source branch',`<span class="mono">${esc(w.branch)}</span>`],['Base',cap(w.base)],['Data policy',w.datasetPolicy==='sanitized'?'Production-shaped · approved sanitization':'Synthetic · generated fixtures'],['Resources',String(sys?.components.length||0)+' isolated resource identities'],['Adapters',esc(sys?.adapters.join(' · '))],['Lifetime',w.ttlHours+' hours on the demo clock'],['Owner',esc(w.owner)]])}<div class="section info-box green">Provision resources → validate data → verify system boundaries. A resource becoming ready does not count as a test pass.</div>`;
      body+=`${w.error?`<p class="form-error" role="alert">${esc(w.error)}</p>`:''}</form>`;
      return {title:'Create preview environment',wide:true,body,actions:button(w.step===1?'Cancel':'Back',w.step===1?'close-modal':'wizard-back','quiet')+button(w.step===3?'Create environment':'Continue',w.step===3?'wizard-create':'wizard-next','primary','',w.step===3?'branch':'chevronRight')};
    }

    function modal() {
      const e=currentPreview();
      if(ui.modal==='scope-picker')return {title:'Projects & systems',body:`<label class="search-box scope-search">${icon('search',17)}<input id="scope-search" type="search" aria-label="Find a project or system" placeholder="Find a project or system…" value="${esc(ui.scopeSearch)}"></label><div id="scope-options">${scopeOptions()}</div>`,actions:button('New project','register-project','quiet','','plus')+button('Register system','register-system','primary','','layers')};
      if(ui.modal==='create-preview')return createModal();
      if(ui.modal==='register-project')return {title:'New project',body:`<p>Group systems with shared ownership. Their environments and release policies stay independent.</p><form id="project-form" class="form-grid one-column">${formInput('name','Project name','','e.g. Developer platform')}${formInput('description','Purpose','','What does this project own?',false)}${formInput('owner','Owner','Platform team','Team or person')}<p class="form-error" id="registration-error" role="alert"></p></form>`,actions:button('Cancel','close-modal','quiet')+button('Create project','save-project','primary','','plus')};
      if(ui.modal==='register-system'){
        const p=ui.modalData?.projectId||ui.projectId!=='all'&&ui.projectId||catalog.projects()[0]?.id;
        return {title:'Register a system',wide:true,body:`<p>Define the repository boundary and adapters. This creates a local demo system with a starter composition.</p><form id="system-form" class="form-grid">${formSelect('projectId','Project',catalog.projects().map(p=>[p.id,p.name]),p)}${formInput('name','System name','','e.g. Billing')}${formInput('repo','Repository','','acme/platform')}${formInput('root','Monorepo root','/','apps/billing')}${formInput('owner','Owner','Platform team','Team or person')}<label class="form-field"><span>Primary deployment adapter</span><select name="adapter">${BranchlineWorkspaceCatalog.ADAPTERS.map(s=>`<option>${esc(s)}</option>`).join('')}</select></label><p class="form-error" id="registration-error" role="alert"></p></form><div class="info-box">A deployed installation would discover the full composition and credentials in the setup wizard. Registration here creates a simulated starter system.</div>`,actions:button('Cancel','close-modal','quiet')+button('Register system','save-system','primary','','layers')};
      }
      if(ui.modal==='preview-manage'&&e)return {title:'Manage '+e.name,body:`<div class="management-context"><strong>${esc(projectName(e.projectId))} / ${esc(systemName(e.systemId))}</strong><span>${esc(e.branch)} · g${e.generation}</span></div><div class="management-list">${[
        ['suspend','Suspend environment','Stop compute; retain isolated data and expiry.',e.capabilities.canSuspend,'pause'],
        ['resume','Resume environment','Restore resources and collect fresh verification.',e.capabilities.canResume,'play'],
        ['extend','Extend lifetime','Add 24 hours to the current expiry.',e.capabilities.canExtend,'clock'],
        ['rebuild','Rebuild system','New artifact generation; invalidate old acceptance.',e.capabilities.canRebuild,'refresh'],
        ['refresh-data','Refresh safe data','New dataset generation; rerun system verification.',e.capabilities.canRefreshData,'database'],
        ['fork','Fork environment','New resource identities and independent verification.',e.capabilities.canFork,'branch'],
        ['destroy','Destroy environment','Remove isolated resources; retain evidence receipts.',e.capabilities.canDestroy,'trash']
      ].filter(row=>row[3]).map(([action,label,desc,allowed,i])=>`<button class="management-action ${action==='destroy'?'destructive':''}" data-action="${['suspend','resume','extend'].includes(action)?'preview-command':'preview-review'}" data-id="${action}">${icon(i,19)}<span><strong>${label}</strong><small>${desc}</small></span>${icon('chevronRight',15)}</button>`).join('')||'<div class="info-box">This archived environment has no live resources. Its verification receipts and event history remain available.</div>'}</div>`,actions:button('Done','close-modal','quiet')};
      if(ui.modal==='preview-review'&&e){
        const action=ui.modalData?.action, labels={destroy:'Destroy environment',rebuild:'Rebuild system','refresh-data':'Refresh safe data',fork:'Fork environment'};
        const details={destroy:'Remove compute and isolated branch data. The original staging baseline is preserved. Evidence receipts and event history remain available.',rebuild:'Create a new artifact and environment generation. Current verification will be retained as history and cannot qualify the new composition.','refresh-data':'Materialize a new approved dataset generation. Existing preview data is replaced and verification starts again against the new binding.',fork:'Create an independent environment from this branch. Resource identities are unique and verification starts from a new receipt.'};
        return {title:labels[action]||'Review change',body:`<p>${details[action]}</p>${kv([['Environment',esc(e.name)],['Project / system',esc(projectName(e.projectId)+' / '+systemName(e.systemId))],['Generation',String(e.generation)],['Artifact',`<span class="mono">${esc(e.artifact)}</span>`],['Dataset',esc(e.dataset.id)],['Resources',String(e.resources.length)+' isolated resources'],['Retained evidence',String(e.history.length)+' prior receipts + current run']])}${action==='destroy'?'<div class="section info-box amber">This removes this simulated environment and its isolated data. It cannot be resumed after teardown.</div>':''}`,actions:button('Cancel','close-modal','quiet')+button(labels[action]||'Confirm','preview-commit',action==='destroy'?'danger':'primary',`data-id="${action}"`,action==='destroy'?'trash':'refresh')};
      }
      if(ui.modal==='preview-scenario'&&e){const s=e.verification.scenarios.find(s=>s.id===ui.modalData);return s?{title:s.name,body:`<div class="section-head">${status(cap(s.status),tone(s.status))}${tag('Generation '+e.verification.generation)}</div><p>${esc(typeof s.evidence==='string'?s.evidence:JSON.stringify(s.evidence))}</p>${kv([['Environment',esc(e.name)],['Run ID',esc(e.verification.runId)],['Artifact',esc(e.verification.artifact)],['Dataset',esc(e.verification.datasetId)],['Scenario',esc(s.id)],['Evidence source','Deterministic local simulation']])}`,actions:button('Done','close-modal','primary')}:null;}
      if(ui.modal==='preview-receipt'&&e){const h=e.history[Number(ui.modalData)];return h?{title:'Retained verification receipt',body:`<p>This evidence describes its original composition. It is never promoted to a pass for a different generation.</p><pre class="code-block">${esc(JSON.stringify(h,null,2))}</pre>`,actions:button('Done','close-modal','primary')}:null;}
      if(ui.modal==='system-resource'){
        const sys=catalog.system(ui.modalData.systemId), c=sys?.components.find(c=>c.id===ui.modalData.id), env=ui.modalData.envId?previews.get(ui.modalData.envId):null, resource=env?.resources.find(r=>r.componentId===c?.id);
        if(!c)return null;
        return {title:c.name,body:`<p>${esc(sys.name)} / ${esc(c.kind)}</p>${kv([['Provider',esc(c.provider)],['Adapter',esc(c.adapter)],['Component ID',esc(c.id)],['Environment',esc(env?.name||'System definition')],['Resource identity',resource?`<span class="mono">${esc(resource.id)}</span>`:'Allocated per preview'],['State',esc(resource?.status||'Declared')],['Dependencies',esc((sys.dependencies||[]).filter(d=>d.from===c.id).map(d=>sys.components.find(n=>n.id===d.to)?.name||d.to).join(', ')||'No outgoing dependencies declared')]])}`,actions:button('Done','close-modal','primary')};
      }
      return null;
    }

    function collectWizard() {
      const form=document.getElementById('preview-form');if(!form)return;
      for(const [key,value] of new FormData(form))ui.wizard[key]=key==='ttlHours'?Number(value):String(value).trim();
    }

    function runPreview(action,payload={}) {
      const e=currentPreview();if(!e)return;
      const result=previews.command(e.id,action,payload);
      if(!result.ok){toast(result.reason||'This action is unavailable.');return;}
      closeModal();
      if(action==='fork'&&result.environment){ui.previewId=result.environment.id;ui.previewFilter='active';ui.mobileOpen=true;ui.view='previews';ui.previewTab='overview';}
      route();render();toast(action==='extend'?'Lifetime extended by 24 hours.':action==='destroy'?'Teardown started. Evidence will be retained.':`${cap(action.replace('-',' '))} accepted in this simulation.`);
    }

    function act(action,el) {
      if(action==='nav'){ui.view=el.dataset.id;ui.mobileOpen=false;normalizeSelection();closeModal();route();render();return true;}
      if(action==='scope-picker'){ui.scopeSearch='';openModal('scope-picker');return true;}
      if(action==='scope-all'){setScope();return true;}
      if(action==='scope-project'){setScope(el.dataset.id);return true;}
      if(action==='scope-system'){const s=catalog.system(el.dataset.id);if(s)setScope(s.projectId,s.id);return true;}
      if(action==='open-system'){const s=catalog.system(el.dataset.id);if(s){ui.view='systems';setScope(s.projectId,s.id);}return true;}
      if(action==='system-previews'){const s=catalog.system(el.dataset.id);if(s){ui.view='previews';setScope(s.projectId,s.id);}return true;}
      if(action==='fleet-destination'){ui.view=el.dataset.id;ui.mobileOpen=false;route();render();return true;}
      if(action==='select-release'){const r=store.get(el.dataset.id);if(!inScope(r.meta)){ui.projectId=r.meta.projectId;ui.systemId=r.meta.systemId;}ui.selected=r.id;ui.view='deployments';ui.mobileOpen=true;ui.tab='overview';ui.cursor=null;closeModal();route();render();return true;}
      if(action==='select-preview'){const e=previews.get(el.dataset.id);ui.previewSearch='';ui.previewFilter=e.state==='destroyed'?'archived':e.state==='suspended'?'suspended':'active';if(!inScope(e)){ui.projectId=e.projectId;ui.systemId=e.systemId;}ui.previewId=e.id;ui.view='previews';ui.mobileOpen=true;ui.previewTab='overview';closeModal();route();render();return true;}
      if(action==='preview-tab'){ui.previewTab=el.dataset.id;ui.mobileOpen=true;route();render();return true;}
      if(action==='preview-filter'){ui.previewFilter=el.dataset.id;reconcilePreviews();route(false);render();return true;}
      if(action==='create-preview'){beginCreate();return true;}
      if(action==='wizard-next'){collectWizard();const w=ui.wizard;w.error='';if(w.step===1&&(!catalog.system(w.systemId)||!w.name||!w.branch||!w.owner)){w.error='Choose a system and enter a name, branch and owner.';}else w.step++;ctx.renderModal();return true;}
      if(action==='wizard-back'){collectWizard();ui.wizard.step=Math.max(1,ui.wizard.step-1);ui.wizard.error='';ctx.renderModal();return true;}
      if(action==='wizard-create'){
        collectWizard();const result=previews.create(ui.wizard);
        if(!result.ok){ui.wizard.error=result.reason;ctx.renderModal();return true;}
        const e=result.environment;ui.projectId=e.projectId;ui.systemId=e.systemId;ui.previewId=e.id;ui.view='previews';ui.previewTab='overview';ui.previewFilter='active';ui.previewSearch='';ui.mobileOpen=true;closeModal();route();render();toast('Preview created. Resource provisioning has started.');return true;
      }
      if(action==='register-project'){openModal('register-project');return true;}
      if(action==='register-system'){openModal('register-system',{projectId:el.dataset.project});return true;}
      if(action==='save-project'){
        const form=document.getElementById('project-form');if(!form.reportValidity())return true;
        const result=catalog.addProject(Object.fromEntries(new FormData(form)));
        if(!result.ok){document.getElementById('registration-error').textContent=result.reason;return true;}
        ui.view='systems';setScope(result.project.id);toast('Project created. Register its first system.');return true;
      }
      if(action==='save-system'){
        const form=document.getElementById('system-form');if(!form.reportValidity())return true;
        const data=Object.fromEntries(new FormData(form)), result=catalog.addSystem({...data,adapters:[data.adapter]});
        if(!result.ok){document.getElementById('registration-error').textContent=result.reason;return true;}
        ui.view='systems';setScope(result.system.projectId,result.system.id);toast('System registered. It is ready for its first preview.');return true;
      }
      if(action==='preview-manage'){openModal('preview-manage');return true;}
      if(action==='preview-review'){const e=currentPreview();openModal('preview-review',{action:el.dataset.id,id:e.id,generation:e.generation,artifact:e.artifact,datasetId:e.dataset.id});return true;}
      if(action==='preview-commit'){
        const e=currentPreview(),p=ui.modalData;if(!p||e.id!==p.id||e.generation!==p.generation||e.artifact!==p.artifact||e.dataset.id!==p.datasetId){closeModal();toast('This environment changed. Review its current composition again.');return true;}
        runPreview(el.dataset.id,el.dataset.id==='destroy'?{confirmed:true}:{});return true;
      }
      if(action==='preview-command'){const cmd=el.dataset.id;if(cmd==='verify-fixed'||cmd==='verify-broken')runPreview('verify',{candidate:cmd==='verify-fixed'?'fixed':'broken'});else runPreview(cmd,cmd==='extend'?{hours:24}:{});return true;}
      if(action==='preview-scenario'||action==='preview-receipt'){openModal(action,el.dataset.id);return true;}
      if(action==='system-resource'){openModal('system-resource',{systemId:el.dataset.system,id:el.dataset.id,envId:el.dataset.env});return true;}
      return false;
    }

    function input(event) {
      if(event.target.id==='preview-search'){ui.previewSearch=event.target.value;const previous=ui.previewId;reconcilePreviews();setHTML('preview-rows',previewRows());if(previous!==ui.previewId)setHTML('preview-detail-shell',previewDetailShell());}
      if(event.target.id==='scope-search'){ui.scopeSearch=event.target.value;setHTML('scope-options',scopeOptions());}
    }

    function change(event) {
      if(!event.target.closest('#preview-form'))return;
      const oldSystem=ui.wizard.systemId;collectWizard();
      if(event.target.name==='projectId'){
        const sys=catalog.systems({projectId:ui.wizard.projectId})[0];ui.wizard.systemId=sys?.id||'';if(sys){ui.wizard.owner=sys.owner;if(sys.dataset.policy.startsWith('synthetic-only'))ui.wizard.datasetPolicy='synthetic';}ctx.renderModal();
      }else if(event.target.name==='systemId'&&oldSystem!==ui.wizard.systemId){const sys=catalog.system(ui.wizard.systemId);ui.wizard.owner=sys?.owner||'';if(sys?.dataset.policy.startsWith('synthetic-only'))ui.wizard.datasetPolicy='synthetic';ctx.renderModal();}
      else if(event.target.name==='datasetPolicy')ctx.renderModal();
    }

    function refreshViews() {
      if(ui.view==='previews'){
        if(currentPreview()?.state==='destroyed'&&ui.previewFilter!=='archived'&&ui.mobileOpen){ui.previewFilter='archived';route(false);render();return;}
        const previous=ui.previewId;reconcilePreviews();const e=currentPreview();if(previous!==ui.previewId){setHTML('preview-detail-shell',previewDetailShell());route(false);}setHTML('preview-rows',previewRows());
        if(e&&inScope(e)){setHTML('preview-detail',previewContent(e));setHTML('preview-actions',previewActions(e));}
        const count=document.getElementById('preview-list-count');if(count)count.textContent=environments().filter(e=>e.state!=='destroyed').length;
      }
      if(ui.view==='systems')setHTML('fleet-live',systemsContent());
      const count=document.getElementById('scope-preview-count');if(count)count.textContent=environments().filter(active).length+' previews';
    }

    function toolResult() {
      const mode='local_simulation', s=scope();
      if(ui.tool==='projects_list')return {mode,scope:s,projects:catalog.projects().filter(p=>ui.projectId==='all'||p.id===ui.projectId),systems:catalog.systems(ui.projectId==='all'?{}:{projectId:ui.projectId}).filter(s=>ui.systemId==='all'||s.id===ui.systemId)};
      if(ui.tool==='preview_environments_list')return {mode,scope:s,summary:previews.summary(s),environments:environments().map(e=>({id:e.id,projectId:e.projectId,systemId:e.systemId,name:e.name,branch:e.branch,state:e.state,activity:e.activity,generation:e.generation,verdict:e.verification.status,artifact:e.artifact,datasetId:e.dataset.id,remainingSeconds:e.remainingSeconds,capabilities:e.capabilities}))};
      if(ui.tool==='preview_environment_get')return {mode,scope:s,environment:currentPreview()};
      if(ui.tool==='preview_environment_action_plan'){
        const e=currentPreview();return {mode,scope:s,environmentId:e?.id,action:'destroy',available:!!e?.capabilities.canDestroy,expectedGeneration:e?.generation,resourceIds:e?.resources.map(r=>r.id)||[],removes:['environment compute','isolated branch data'],retains:['verification receipts','lifecycle journal','parent staging baseline'],requiresReview:true,completion:'Observed resource teardown; command acceptance is not completion'};
      }
      return null;
    }

    return {scope,inScope,releases,environments,currentPreview,normalizeSelection,scopeBar,route:routeState,readRoute,releaseRows,releaseRecord,previewWorkspace,previewRows,previewContent,conditions,inboxContent,systemsWorkspace,modal,act,input,change,refresh:refreshViews,toolResult,empty};
  };
})(typeof window==='undefined'?globalThis:window);
