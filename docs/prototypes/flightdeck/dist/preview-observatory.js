(function (root, factory) {
  'use strict';
  root.RunwayPreviewObservatory = root.FlightdeckPreviewObservatory = factory;
  if (typeof module === 'object' && module.exports) module.exports = factory;
})(typeof window === 'undefined' ? globalThis : window, function (ctx) {
  'use strict';
  const {ui, catalog, previews, integrations, esc, icon, render, route, toast, setHTML} = ctx;
  const tabs = ['system', 'data', 'tests', 'lifecycle'];
  const tabNames = {system:'System map', data:'Data lineage', tests:'Verification', lifecycle:'Lifecycle'};
  const tone = status => ['ready','passed','deleted','destroyed'].includes(status) ? 'green' : ['failed'].includes(status) ? 'red' : ['suspended','invalidated','destroying'].includes(status) ? 'amber' : ['running','provisioning','verifying','rebuilding','resuming','refreshing','deleting'].includes(status) ? 'blue' : 'neutral';
  const label = status => ({ready:'Ready', passed:'Passed', failed:'Failed', suspended:'Suspended', invalidated:'Needs verification', destroyed:'Archived', destroying:'Tearing down', provisioning:'Provisioning', verifying:'Verifying', running:'Running', pending:'Pending', deleted:'Removed', rebuilding:'Rebuilding', resuming:'Resuming', refreshing:'Refreshing data', deleting:'Removing'}[status] || status || 'Pending');
  const glyph = status => ['passed','ready','deleted','destroyed'].includes(status) ? 'check' : status==='failed' ? 'warning' : ['invalidated','suspended'].includes(status) ? 'pause' : 'activity';
  const pill = (status, name) => `<span class="env-status ${tone(status)}">${icon(glyph(status),14)}${esc(name || label(status))}</span>`;
  const short = value => String(value || 'Not recorded').replace(/^sha256:/,'').slice(0,12);
  const num = value => Number(value || 0).toLocaleString('en-US');
  const hours = seconds => seconds < 3600 ? `${Math.max(0,Math.ceil(seconds / 60))}m` : `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
  const timestamp = seconds => Number.isFinite(seconds) ? new Date(seconds * 1000).toISOString().slice(11,19) + ' UTC' : 'Not recorded';
  const scope = () => ({projectId:ui.projectId || 'all', systemId:ui.systemId || 'all'});
  const inScope = env => env && (ui.projectId === 'all' || !ui.projectId || env.projectId === ui.projectId) && (ui.systemId === 'all' || !ui.systemId || env.systemId === ui.systemId);
  const all = () => previews.list(scope());
  const filtered = () => all().filter(env => {
    const q=String(ui.observatorySearch || '').trim().toLowerCase();
    const f=ui.observatoryFilter || 'active';
    return (!q || [env.name,env.system,env.branch,env.owner,env.id].join(' ').toLowerCase().includes(q)) && (f==='all' || f==='failed' && env.verification.status==='failed' || f==='active' && env.state!=='destroyed' || f==='archived' && env.state==='destroyed');
  });
  function normalizeSelection() {
    if(!tabs.includes(ui.observatoryTab)) ui.observatoryTab='system';
    const items=filtered();
    const selected=previews.get(ui.observatoryId);
    if(!selected || !inScope(selected) || !items.some(env=>env.id===selected.id)) ui.observatoryId=items[0]?.id || null;
    return previews.get(ui.observatoryId);
  }
  const current = () => normalizeSelection();
  const stateOf = env => env.state==='ready' ? env.activity || (env.verification.status==='failed' ? 'failed' : env.verification.status==='passed' ? 'passed' : 'ready') : env.state;
  function action(name,type,attrs='',kind='quiet',disabled=false) {
    return `<button class="button ${kind}" data-action="${type}" ${attrs} ${disabled?'disabled':''}>${esc(name)}</button>`;
  }
  function external(type,env) {
    const system=catalog.system(env.systemId);
    const evidence=env.verification;
    const context={projectId:env.projectId,systemId:env.systemId,buildId:env.buildId,verificationId:evidence.runId,sourceRevision:env.sourceRevision,repository:system?.repo,root:system?.root,ref:env.branch,artifactDigest:/^sha256:[a-f0-9]{64}$/i.test(env.artifact)?env.artifact:undefined,status:evidence.status==='invalidated'?'inconclusive':evidence.status,reason:`Preview ${env.id}, generation ${env.generation}, dataset ${env.dataset.id}. ${evidence.reason}`};
    const result=integrations?.[type]?.(type==='verify'&&!env.buildId?{}:context);
    if(!result?.url || !/^https:\/\//.test(result.url))return '';
    const name=type==='verify'?'Verify':'Dataflare';
    return `<a class="env-text-link" href="${esc(result.url)}" target="_blank" rel="noopener noreferrer" title="${esc(result.reason || '')}">${name}${icon('external',13)}</a>`;
  }
  function listHTML() {
    const items=filtered();
    return items.map(env=>`<button class="env-list-row ${env.id===ui.observatoryId?'selected':''}" data-action="env-select" data-id="${esc(env.id)}" ${env.id===ui.observatoryId?'aria-current="true"':''}><span class="env-list-top"><strong>${esc(env.system)}</strong>${pill(stateOf(env))}</span><span class="env-list-name">${esc(env.name)}</span><span class="env-list-branch">${icon('branch',13)}${esc(env.branch)}</span><span class="env-list-segments" aria-label="${env.readyResources} of ${env.resourceCount} resources ready">${env.resources.map(r=>`<i class="${tone(r.status)} ${['provisioning','deleting'].includes(r.status)?'moving':''}" title="${esc(r.name+' · '+label(r.status))}"></i>`).join('')}</span><span class="env-list-meta"><span>G${env.generation} · ${env.resourceCount} resources</span><span class="${env.remainingSeconds<3600&&env.state!=='destroyed'?'amber':''}">${env.state==='destroyed'?'Evidence retained':hours(env.remainingSeconds)+' left'}</span></span></button>`).join('') || `<div class="env-empty"><strong>No matching environments</strong><p>Change the filter or provision a system preview.</p></div>`;
  }
  function heading(env) {
    const s=stateOf(env), phase=env.operation;
    return `<header class="env-detail-head"><button class="env-mobile-back" data-action="env-back">${icon('chevronRight',14)}Environments</button><div class="env-identity-line"><div><div class="env-eyebrow">${esc(env.system)} / ${esc(env.base)} branch</div><h1>${esc(env.name)}</h1></div>${pill(s)}</div><div class="env-detail-meta"><span>${icon('branch',14)}${esc(env.branch)}</span><span>Generation <b>${env.generation}</b></span><span>${icon('clock',14)}${env.state==='destroyed'?'Lease closed':hours(env.remainingSeconds)+' remaining'}</span><span>${esc(env.owner)}</span></div>${phase?`<div class="env-operation-strip ${tone(s)}"><div><span>${esc(label(env.activity || env.state))}</span><strong>${Math.round(phase.progress)}%</strong></div><div class="env-progress"><i style="width:${Math.max(0,Math.min(100,phase.progress))}%"></i></div></div>`:''}<nav class="env-tabs" aria-label="Preview diagnostics">${tabs.map(tab=>`<button data-action="env-tab" data-id="${tab}" class="${ui.observatoryTab===tab?'active':''}" ${ui.observatoryTab===tab?'aria-current="page"':''}>${esc(tabNames[tab])}</button>`).join('')}</nav></header>`;
  }
  function identities(env) {
    return `<div class="env-identities"><div><span>Release composition</span><code title="${esc(env.artifact)}">${esc(short(env.artifact))}</code></div><div><span>Resource change plan</span><span class="env-plan-unknown">Not recorded</span></div><div><span>Dataset</span><code title="${esc(env.dataset.id)}">${esc(env.dataset.id)}</code></div><div><span>Verification</span>${pill(env.verification.status,env.verification.status==='passed'?`${env.verification.passed}/${env.verification.total} passed`:label(env.verification.status))}</div></div>`;
  }
  function topology(env) {
    const system=catalog.system(env.systemId), resources=env.resources;
    const lookup=new Map(resources.map(r=>[r.componentId,r]));
    const edges=(system?.dependencies || []).filter(edge=>lookup.has(edge.from)&&lookup.has(edge.to));
    const depth=new Map(resources.map(r=>[r.componentId,0]));
    for(let pass=0;pass<resources.length;pass++) for(const edge of edges) depth.set(edge.to,Math.min(3,Math.max(depth.get(edge.to),depth.get(edge.from)+1)));
    const columns=[[],[],[],[]];
    resources.forEach(resource=>columns[depth.get(resource.componentId)].push(resource));
    const nonempty=columns.filter(column=>column.length);
    const w=Math.max(640,nonempty.length*196-16), h=Math.max(220,...nonempty.map(column=>column.length*100+16));
    const positions=new Map();
    nonempty.forEach((column,x)=>column.forEach((resource,y)=>positions.set(resource.componentId,{x:x*196+6,y:y*100+12})));
    const selected=resources.find(r=>r.id===ui.observatoryResourceId) || resources[0];
    const line=edge=>{const a=positions.get(edge.from),b=positions.get(edge.to); if(!a||!b)return ''; const live=['provisioning','verifying','rebuilding','resuming'].includes(env.activity)||env.state==='provisioning';return `<path class="${live?'moving':''}" d="M ${a.x+174} ${a.y+34} C ${a.x+192} ${a.y+34}, ${b.x-18} ${b.y+34}, ${b.x} ${b.y+34}"/>`;};
    const resourceIcon = kind => ['database','state'].includes(kind)?'database':kind==='queue'?'queue':['object-store','storage'].includes(kind)?'box':['sandbox','boundary'].includes(kind)?'shield':'cloud';
    return `<section class="env-panel"><header><div><h2>Isolated system</h2><p>${resources.length} resources · ${edges.length} declared dependencies</p></div><span class="env-kicker">Lease G${env.generation}</span></header><div class="env-map-scroll" tabindex="0" aria-label="System dependency map; scroll horizontally when needed"><div class="env-map" style="width:${w}px;height:${h}px"><svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" class="env-edges" aria-hidden="true">${edges.map(line).join('')}</svg>${resources.map(resource=>{const p=positions.get(resource.componentId);return `<button class="env-node ${tone(resource.status)} ${selected?.id===resource.id?'selected':''}" style="left:${p.x}px;top:${p.y}px" data-action="env-resource" data-id="${esc(resource.id)}" aria-label="${esc(resource.name+' · '+label(resource.status))}"><span>${icon(resourceIcon(resource.kind),16)}<strong>${esc(resource.name)}</strong></span><small>${esc(resource.provider)} · ${esc(label(resource.status))}</small></button>`;}).join('')}</div></div>${selected?`<div class="env-resource-inspect"><div><span class="env-eyebrow">Selected resource</span><strong>${esc(selected.name)}</strong>${pill(selected.status)}</div><dl><div><dt>Physical name</dt><dd><code>${esc(selected.resourceName)}</code></dd></div><div><dt>Ownership</dt><dd>${esc(selected.ownership)} · G${selected.generation}</dd></div><div><dt>Binding boundary</dt><dd>${selected.isolated?'Preview namespace':'Shared dependency'}</dd></div></dl></div>`:''}</section>`;
  }
  function timeline(env,limit=6) {
    return `<div class="env-event-list">${env.events.slice(0,limit).map(event=>`<article><span class="env-event-icon ${event.tone}">${icon(event.tone==='red'?'warning':event.tone==='green'?'check':'activity',13)}</span><div><strong>${esc(event.title)}</strong><p>${esc(event.detail)}</p></div><time>${timestamp(event.time)}</time></article>`).join('') || '<p class="env-muted">No events have been recorded.</p>'}</div>`;
  }
  function systemView(env) {
    const sinks=env.resources.filter(r=>['sandbox','boundary'].includes(r.kind));
    const running=env.verification.status==='running';
    const active=env.verification.scenarios.filter(s=>s.status==='running');
    return `${identities(env)}${topology(env)}<div class="env-two-columns"><section class="env-panel"><header><div><h2>Scenario activity</h2><p>Application behavior across the composition</p></div>${pill(env.verification.status)}</header><div class="env-panel-body"><h3>${running?esc(active[0]?.name||'Preparing required scenarios'):env.verification.status==='failed'?'Duplicate effects detected':env.verification.status==='passed'?'Required scenarios completed':'Verification is not current'}</h3><p>${esc(env.verification.reason)}</p><div class="env-test-strip">${env.verification.scenarios.map(s=>`<button class="${tone(s.status)} ${s.status==='running'?'moving':''}" title="${esc(s.name+' · '+label(s.status))}" data-action="env-scenario" data-id="${esc(s.id)}" aria-label="${esc(s.name+' · '+label(s.status))}"></button>`).join('')}</div>${action('Inspect verification','env-tab','data-id="tests"')}</div></section><section class="env-panel"><header><div><h2>Outbound boundary</h2><p>External effects stay inside the test boundary</p></div>${icon('shield',18)}</header><div class="env-panel-body">${sinks.length?sinks.map(r=>`<div class="env-sink-row"><span>${icon('shield',16)}${esc(r.name)}</span>${pill(r.status)}</div>`).join(''):'<p>No external sandbox is declared in this composition. The preview policy blocks undeclared outbound effects.</p>'}<p class="env-note">${sinks.length?'Stateful sandbox components are part of the declared resource graph.':'A calendar, email or Confluence sandbox must be declared before testing those external paths.'} Capture counts are not recorded by this fixture.</p></div></section></div><section class="env-panel"><header><h2>Environment journal</h2><button class="env-text-link" data-action="env-tab" data-id="lifecycle">All events</button></header>${timeline(env,4)}</section>`;
  }
  function dataView(env) {
    const d=env.dataset, valid=d.validated&&!['destroyed','destroying'].includes(env.state);
    return `<div class="env-section-intro"><div><h2>Production-shaped, preview-owned</h2><p>${esc(d.policy)}. Materialization and verification are separate gates.</p></div>${action('Refresh data','env-review','data-id="refresh-data"','quiet',!env.capabilities.canRefreshData)}</div><div class="env-data-flow"><div><span>Source boundary</span><strong>${esc(d.source)}</strong><code>${esc(d.sourceRevision)}</code></div><i>${icon('chevronRight',18)}</i><div><span>Transformation policy</span><strong>${esc(d.mode==='synthetic'?'Shape-preserving generation':'Deterministic masking')}</strong><small>${esc(catalog.system(env.systemId)?.dataset?.policy || d.policy)}</small></div><i>${icon('chevronRight',18)}</i><div class="${valid?'green':''}"><span>Preview data copy</span><strong>${esc(d.name)}</strong><code>${esc(d.id)}</code></div></div><div class="env-data-counts"><div><span>Relational rows</span><strong>${num(d.rows)}</strong></div><div><span>Linked objects</span><strong>${num(d.objects)}</strong></div><div><span>Data generation</span><strong>${d.generation}</strong></div><div><span>Materialization</span>${pill(valid?'passed':'pending',valid?'Validated':env.state==='destroyed'?'Removed':'Pending')}</div></div><div class="env-two-columns"><section class="env-panel"><header><h2>Materialization checks</h2><span class="env-kicker">Scenario results</span></header><div class="env-check-list">${d.checks.map(check=>`<div><span class="env-check-mark ${valid?'green':'neutral'}">${icon(valid?'check':'circle',16)}</span><span>${esc(check)}</span><small>${valid?'Simulated pass':'Not current'}</small></div>`).join('')}</div></section><section class="env-panel"><header><h2>Lineage and fidelity</h2></header><dl class="env-facts"><div><dt>Source revision</dt><dd><code>${esc(d.sourceRevision)}</code></dd></div><div><dt>Source watermark</dt><dd class="amber">Not recorded in this fixture</dd></div><div><dt>Parent data copy</dt><dd><code>${esc(d.parentDatasetId || 'Initial materialization')}</code></dd></div><div><dt>Credential scope</dt><dd>${esc(d.credentials)}</dd></div><div><dt>Distribution report</dt><dd class="amber">Contract only · no measured report</dd></div><div><dt>Copy semantics</dt><dd>${esc(d.materialization)}</dd></div></dl></section></div><div class="env-callout"><span>${icon('info',18)}</span><p>Refreshing data retains the release artifact and creates a new environment generation. Existing verification becomes historical until this exact data copy has been tested.</p></div>${review(env)}`;
  }
  function testsView(env) {
    const v=env.verification, selected=v.scenarios.find(s=>s.id===ui.observatoryScenarioId)||v.scenarios.find(s=>s.status==='failed')||v.scenarios.find(s=>s.status==='running')||v.scenarios[0];
    return `<div class="env-section-intro"><div><h2>Verify the full composition</h2><p>Evidence is bound to artifact, dataset, and environment generation.</p></div><div class="env-inline-actions">${external('verify',env)}${action('Run again','env-command','data-id="verify"','primary',!env.capabilities.canVerify)}</div></div><div class="env-verdict ${tone(v.status)}"><span>${icon(glyph(v.status),24)}</span><div><strong>${v.status==='passed'?'All required scenarios passed':v.status==='failed'?'Verification blocks acceptance':v.status==='running'?'Verification in progress':'A fresh verification is required'}</strong><p>${esc(v.reason)}</p></div><b>${v.passed}<small> / ${v.total}</small></b></div><div class="env-evidence-identity"><span>Run <code>${esc(v.runId || 'Not started')}</code></span><span>G${v.generation}</span><span>Artifact <code>${esc(short(v.artifact))}</code></span><span>Dataset <code>${esc(v.datasetId)}</code></span></div><section class="env-panel"><header><h2>System scenarios</h2><span class="env-kicker">${v.assertions} assertion contract</span></header><div class="env-scenarios">${v.scenarios.length?v.scenarios.map((s,i)=>`<button data-action="env-scenario" data-id="${esc(s.id)}" class="env-scenario ${selected?.id===s.id?'selected':''}"><span class="env-scenario-number">${String(i+1).padStart(2,'0')}</span><span class="env-scenario-name"><strong>${esc(s.name)}</strong><span class="env-progress ${tone(s.status)}"><i style="width:${s.progress}%"></i></span></span>${pill(s.status)}</button>`).join(''):'<div class="env-panel-body"><p>Scenarios start after resource readiness and data materialization.</p></div>'}</div>${selected?`<div class="env-scenario-evidence"><div>${icon('document',18)}<strong>${esc(selected.name)}</strong></div><p>${esc(selected.evidence)}</p><code>${esc(v.runId)} / ${esc(selected.id)}</code></div>`:''}</section><div class="env-two-columns"><section class="env-panel"><header><h2>Fault rehearsal</h2></header><div class="env-panel-body"><p>Inject a lost-response / duplicate-effect candidate and watch the verification gate fail. The candidate receives a new artifact and generation.</p><div class="env-inline-actions">${action('Inject duplicate effect','env-review','data-id="verify-broken"','quiet',!env.capabilities.canVerify)}${action('Rebuild fixed candidate','env-review','data-id="rebuild"','quiet',!env.capabilities.canRebuild)}</div></div></section><section class="env-panel"><header><h2>Retained evidence</h2><span class="env-kicker">${env.history.length} prior runs</span></header><div class="env-history">${env.history.slice(0,4).map((h,i)=>`<details><summary>${pill(h.status)}<span>Generation ${h.generation}</span><code>${esc(short(h.artifact))}</code></summary><p>${esc(h.archiveReason)}</p><pre>${esc(JSON.stringify({runId:h.runId,generation:h.generation,artifact:h.artifact,datasetId:h.datasetId,status:h.status,passed:h.passed,failed:h.failed},null,2))}</pre></details>`).join('')||'<p class="env-muted">Prior receipts appear here after a generation change or another test run.</p>'}</div></section></div><p class="env-note">${env.buildId?'Verify opens with the source build and verification context. The receiving system must resolve that evidence.':'This preview has local scenario receipts without an upstream build identity. The Verify link opens its workspace; it does not claim an authoritative remote receipt.'}</p>${review(env)}`;
  }
  function lifecycleView(env) {
    const removed=env.resources.filter(r=>r.status==='deleted').length, remaining=env.resources.filter(r=>r.status!=='deleted');
    return `<div class="env-section-intro"><div><h2>Lease and resource ownership</h2><p>Teardown removes preview-owned resources and retains the evidence trail.</p></div>${pill(env.state)}</div><div class="env-data-counts"><div><span>Lease generation</span><strong>${env.generation}</strong></div><div><span>Time remaining</span><strong>${env.state==='destroyed'?'Closed':hours(env.remainingSeconds)}</strong></div><div><span>Resources remaining</span><strong>${remaining.length}<small> / ${env.resources.length}</small></strong></div><div><span>Daily estimate</span><strong>$${env.costPerDay.toFixed(2)}</strong><small>Scenario estimate</small></div></div><div class="env-inline-actions env-lifecycle-actions">${action('Extend 24 hours','env-command','data-id="extend"','quiet',!env.capabilities.canExtend)}${env.state==='suspended'?action('Resume system','env-command','data-id="resume"','primary',!env.capabilities.canResume):action('Suspend compute','env-command','data-id="suspend"','quiet',!env.capabilities.canSuspend)}${action('Fork environment','env-command','data-id="fork"','quiet',!env.capabilities.canFork)}${action('Review teardown','env-review','data-id="destroy"','danger',!env.capabilities.canDestroy)}</div>${review(env)}<section class="env-panel"><header><div><h2>Teardown inventory</h2><p>${removed} removed · ${remaining.length} resources remain</p></div><span class="env-kicker">Owner: this lease</span></header><div class="env-resource-table">${env.resources.map(r=>`<div><span><strong>${esc(r.name)}</strong><code>${esc(r.resourceName)}</code></span><span>${esc(r.provider)}</span><span>G${r.generation}</span>${pill(r.status)}</div>`).join('')}</div></section><div class="env-callout"><span>${icon('shield',18)}</span><p>${env.state==='destroyed'?'This generation is archived. Test receipts and resource identities remain available; live resources have been removed in the simulation.':'Destructive actions bind this preview ID, generation, artifact and dataset. If that subject changes before confirmation, the review is rejected.'}</p></div><section class="env-panel"><header><h2>Ordered event journal</h2><span class="env-kicker">${env.events.length} retained events</span></header>${timeline(env,30)}</section>`;
  }
  function review(env) {
    const r=ui.observatoryReview;
    if(!r || r.id!==env.id)return '';
    const names={destroy:'Remove this preview',rebuild:'Build a fixed candidate','refresh-data':'Materialize a new data generation','verify-broken':'Rehearse a duplicate effect'};
    const description={destroy:`Remove ${env.resources.length} preview-owned resources. Preserve verification history and inventory.`,rebuild:'Create a new artifact and generation, then provision and verify it. Current receipts remain historical.','refresh-data':'Retain the artifact, replace the data copy, and run fresh verification against the new generation.','verify-broken':'Select a different simulated candidate that duplicates durable effects. Its new artifact and generation must fail verification.'};
    return `<section class="env-review ${r.action==='destroy'?'danger':''}" aria-label="Review preview operation" tabindex="-1"><div><span class="env-eyebrow">Review operation</span><h3>${esc(names[r.action])}</h3><p>${esc(description[r.action])}</p><code>${esc(r.id)} · G${r.generation} · ${esc(short(r.artifact))}</code></div><div class="env-inline-actions">${action('Cancel','env-cancel-review')}${action(r.action==='destroy'?'Confirm teardown':'Confirm rehearsal','env-confirm',`data-id="${esc(r.action)}"`,r.action==='destroy'?'danger':'primary')}</div></section>`;
  }
  function bodyHTML(env) {
    if(!env)return `<div class="env-empty env-empty-detail">${icon('layers',30)}<h2>Inspect a complete environment</h2><p>Select a preview or create one from a system composition.</p>${action('Create preview','create-preview','','primary')}</div>`;
    return `<div id="env-detail-heading">${heading(env)}</div><div class="env-detail-scroll" id="env-detail-content">${ui.observatoryTab==='data'?dataView(env):ui.observatoryTab==='tests'?testsView(env):ui.observatoryTab==='lifecycle'?lifecycleView(env):systemView(env)}</div><footer class="env-detail-footer"><span>${icon('lock',13)}Isolated browser simulation</span><span>${external('dataflare',env)}${external('verify',env)}</span></footer>`;
  }
  function view() {
    const env=normalizeSelection(), summary=previews.summary(scope());
    const canReference=(!ui.systemId||ui.systemId==='all'||ui.systemId==='hiring-platform')&&(!ui.projectId||ui.projectId==='all'||ui.projectId==='customer')&&!!catalog.system('hiring-platform');
    return `<div class="env-observatory ${ui.observatoryOpen?'detail-open':''}"><aside class="env-sidebar"><header><div class="env-eyebrow">Preview environments</div><h1>Systems in rehearsal</h1><p><b id="env-active-count">${summary.active}</b> active · browser-local simulation</p></header><div class="env-sidebar-actions">${action('New preview','create-preview','','primary')}${canReference?action('Candidate hub reference','env-reference','','quiet'):''}</div><label class="env-search">${icon('search',16)}<input id="env-search" type="search" value="${esc(ui.observatorySearch || '')}" placeholder="Find a system or branch" aria-label="Search preview environments"></label><div class="env-filters" aria-label="Environment filter">${[['active','Active'],['failed','Failed'],['archived','Archived'],['all','All']].map(([id,name])=>`<button data-action="env-filter" data-id="${id}" class="${(ui.observatoryFilter||'active')===id?'active':''}" aria-pressed="${(ui.observatoryFilter||'active')===id}">${name}</button>`).join('')}</div><div class="env-list" id="env-list">${listHTML()}</div><footer><span>${icon('shield',14)}Scoped to this workspace</span><span>Production effects excluded</span></footer></aside><section class="env-detail" id="env-detail" aria-label="Preview environment diagnostics">${bodyHTML(env)}</section></div>`;
  }
  function refresh() {
    if(ui.view!=='environments')return;
    const previous=ui.observatoryId, env=normalizeSelection();
    if(previous!==ui.observatoryId){route(false);setHTML('env-detail',bodyHTML(env));}
    else if(env){setHTML('env-detail-heading',heading(env));setHTML('env-detail-content',ui.observatoryTab==='data'?dataView(env):ui.observatoryTab==='tests'?testsView(env):ui.observatoryTab==='lifecycle'?lifecycleView(env):systemView(env));}
    setHTML('env-list',listHTML());
    if(typeof document!=='undefined'){const count=document.getElementById('env-active-count');if(count)count.textContent=previews.summary(scope()).active;}
  }
  function finish(message) {route();render();if(ui.observatoryReview&&typeof document!=='undefined'){const review=document.querySelector('.env-review');review?.scrollIntoView?.({block:'nearest'});review?.focus?.({preventScroll:true});}if(message)toast(message);}
  function execute(env,type,payload={}) {
    const result=previews.command(env.id,type,payload);
    if(!result.ok){toast(result.reason);return result;}
    if(type==='fork'){ui.observatoryId=result.environment.id;ui.observatoryFilter='active';ui.observatorySearch='';ui.observatoryOpen=true;ui.observatoryTab='system';}
    if(type==='destroy')ui.observatoryFilter='all';
    ui.observatoryReview=null;
    finish({extend:'Lease extended by 24 hours.',destroy:'Teardown started. Retained evidence stays available.',verify:'Verification started against this composition.',rebuild:'New candidate generation is provisioning.','refresh-data':'New data copy is materializing.',fork:'An independent preview lease is provisioning.',suspend:'Compute suspended; current evidence is now historical.',resume:'New availability generation is provisioning.'}[type]);
    return result;
  }
  function act(type,el) {
    if(!type.startsWith('env-'))return false;
    const d=el?.dataset || {};
    if(type==='env-select'){
      const chosen=previews.get(d.id);if(!inScope(chosen)){toast('This preview is outside the selected scope.');return true;}
      ui.observatoryId=chosen.id;ui.observatoryOpen=true;ui.observatoryResourceId=null;ui.observatoryScenarioId=null;ui.observatoryReview=null;finish();return true;
    }
    if(type==='env-back'){ui.observatoryOpen=false;finish();return true;}
    if(type==='env-filter'){if(['active','failed','archived','all'].includes(d.id))ui.observatoryFilter=d.id;ui.observatoryReview=null;normalizeSelection();finish();return true;}
    if(type==='env-tab'){if(tabs.includes(d.id))ui.observatoryTab=d.id;ui.observatoryReview=null;finish();return true;}
    if(type==='env-reference'){
      const system=catalog.system('hiring-platform');
      if(!system||!inScope({projectId:system.projectId,systemId:system.id})){toast('Select the Hiring platform or an all-systems scope first.');return true;}
      const existing=all().find(env=>env.systemId===system.id&&env.branch==='preview/booking-resilience'&&!['destroyed','destroying'].includes(env.state));
      const result=existing?{ok:true,environment:existing}:previews.create({projectId:system.projectId,systemId:system.id,name:'Candidate hub · Booking resilience',branch:'preview/booking-resilience',owner:system.owner,base:'staging',datasetPolicy:'synthetic',ttlHours:24});
      if(!result.ok){toast(result.reason);return true;}
      ui.observatoryId=result.environment.id;ui.observatoryOpen=true;ui.observatoryFilter='active';ui.observatorySearch='';ui.observatoryTab='system';finish(existing?'Opened the current reference preview.':'Candidate hub reference is provisioning.');return true;
    }
    const env=current();if(!env){toast('Select a preview environment.');return true;}
    if(type==='env-resource'){if(env.resources.some(r=>r.id===d.id))ui.observatoryResourceId=d.id;refresh();return true;}
    if(type==='env-scenario'){ui.observatoryTab='tests';if(env.verification.scenarios.some(s=>s.id===d.id))ui.observatoryScenarioId=d.id;finish();return true;}
    if(type==='env-review'){
      if(!['destroy','rebuild','refresh-data','verify-broken'].includes(d.id))return true;
      ui.observatoryReview={action:d.id,id:env.id,generation:env.generation,artifact:env.artifact,datasetId:env.dataset.id};finish();return true;
    }
    if(type==='env-cancel-review'){ui.observatoryReview=null;finish();return true;}
    if(type==='env-confirm'){
      const pending=ui.observatoryReview;
      if(!pending||pending.action!==d.id||pending.id!==env.id||pending.generation!==env.generation||pending.artifact!==env.artifact||pending.datasetId!==env.dataset.id){ui.observatoryReview=null;finish('This environment changed. Review its current generation again.');return true;}
      execute(env,d.id==='verify-broken'?'verify':d.id,d.id==='destroy'?{confirmed:true}:d.id==='verify-broken'?{candidate:'broken'}:{});return true;
    }
    if(type==='env-command'){
      if(['extend','resume','suspend','fork','verify'].includes(d.id))execute(env,d.id,d.id==='extend'?{hours:24}:{});
      return true;
    }
    return false;
  }
  function input(event) {
    if(event.target.id!=='env-search')return false;
    ui.observatorySearch=event.target.value;ui.observatoryReview=null;refresh();return true;
  }
  return {view,refresh,act,input,change:()=>false,normalizeSelection};
});
