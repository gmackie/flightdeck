(function (root) {
  'use strict';

  root.RunwayControlUI = root.FlightdeckControlUI = function (ctx) {
    const {ui, control, catalog, integrations, esc, icon, render, route, toast, setHTML} = ctx;
    const tabs = [
      ['resources', 'Resources', 'layers'], ['plans', 'Change plans', 'document'],
      ['recovery', 'Recovery', 'undo'], ['providers', 'Providers', 'plug'],
      ['runtime', 'Runtime', 'activity'], ['mcp', 'MCP', 'code']
    ];
    const meta = {
      resources: ['Resource control', 'Desired state, observed reality, and who owns the next change.'],
      plans: ['Change plans', 'An exact change for an exact target. Every clearance binds its inputs.'],
      recovery: ['Recovery', 'Preserve the failure. Authorize the repair. Observe the restoration.'],
      providers: ['Deployment providers', 'One flight model. Explicit ownership and capabilities for every path.'],
      runtime: ['Control-plane runtime', 'Independent work keeps moving while uncertain operations stay fenced.'],
      mcp: ['MCP command desk', 'Inspect and exercise the same local command contract as the interface.']
    };
    const names = {granted:'Granted',consumed:'Consumed',ready:'In sync',drifted:'Drift detected',unknown:'Outcome unknown',blocked:'Blocked',applying:'Applying',awaiting_clearance:'Needs clearance',approved:'Cleared',succeeded:'Observed complete',failed:'Failed · effects retained',stale:'Plan stale',recovered:'Recovered',needs_plan:'Repair needed',running:'Observing repair',not_checked:'Not checked',checked:'Preflight checked',healthy:'Healthy',degraded:'Degraded',paused:'Paused',available:'Supported in scenario',limited:'Limited',missing:'Not supported',pass:'Passed',pending:'Pending',fail:'Failed',none:'No effects',applied:'Applied effects'};
    const color = s => ['ready','succeeded','recovered','approved','granted','healthy','pass','checked','available'].includes(s)?'green':['failed','fail','blocked','missing'].includes(s)?'red':['drifted','unknown','stale','needs_plan','awaiting_clearance','degraded','limited','paused'].includes(s)?'amber':['applying','running','pending'].includes(s)?'blue':'muted';
    const title = s => names[s] || String(s || 'Unknown').replace(/_/g, ' ');
    const scope = () => ({...(ui.projectId&&ui.projectId!=='all'?{projectId:ui.projectId}:{}),...(ui.systemId&&ui.systemId!=='all'?{systemId:ui.systemId}:{})});
    let lastScopeKey = null;
    const data = () => {
      const selectedScope = scope(), key = JSON.stringify(selectedScope);
      if (key !== lastScopeKey) {
        ui.controlToolResult = null;
        ui.controlToolRecord = null;
        ui.controlToolAt = null;
        ui.controlLastResult = null;
        lastScopeKey = key;
      }
      return control.snapshot(selectedScope);
    };
    const tab = () => tabs.some(t=>t[0]===ui.controlTab)?ui.controlTab:'resources';
    const collection = (s, t=tab()) => s[t==='recovery'?'recoveries':t==='runtime'?'runners':t] || [];
    const system = id => catalog.system(id)?.name || id || 'Workspace';
    const short = (s,n=16) => String(s || '—').length>n?String(s).slice(0,n)+'…':String(s||'—');
    const fmt = v => Number(v||0).toLocaleString('en-US');
    const when = n => {n=Math.max(0,Math.floor(n||0));return `T+${String(Math.floor(n/3600)).padStart(2,'0')}:${String(Math.floor(n/60)%60).padStart(2,'0')}:${String(n%60).padStart(2,'0')}`;};
    const age = (now,at) => at==null?'Not observed':Math.max(0,Math.floor(now-at))<2?'Just observed':`${Math.max(0,Math.floor(now-at))}s ago`;
    const code = v => `<code title="${esc(v||'')}">${esc(short(v,24))}</code>`;
    const state = (s,label) => `<span class="ctl-state ${color(s)}">${icon(['ready','succeeded','recovered','approved','granted','pass','healthy','checked'].includes(s)?'check':['applying','running','pending'].includes(s)?'activity':['blocked','failed','fail'].includes(s)?'warning':['unknown','stale','drifted'].includes(s)?'clock':'circle',14)}${esc(label||title(s))}</span>`;
    const btn = (label,action,attrs='',primary=false,disabled=false) => `<button class="ctl-button${primary?' primary':''}" data-action="${action}" ${attrs} ${disabled?'disabled':''}>${esc(label)}</button>`;
    const commandButton = (label,command,id,primary=false,disabled=false,extra='') => btn(label,'ctl-command',`data-command="${esc(command)}" data-id="${esc(id||'')}" ${extra}`,primary,disabled);
    const fact = (label,value) => `<div><dt>${esc(label)}</dt><dd>${value}</dd></div>`;
    const empty = (name,description) => `<div class="ctl-empty">${icon('layers',28)}<h2>${esc(name)}</h2><p>${esc(description)}</p></div>`;
    const progress = (value,label='Operation progress') => `<div class="ctl-progress" role="progressbar" aria-label="${esc(label)}" aria-valuenow="${Math.round(Math.max(0,Math.min(100,value||0)))}" aria-valuemin="0" aria-valuemax="100"><i style="width:${Math.max(0,Math.min(100,value||0))}%"></i></div>`;
    const link = (kind,r,label) => {
      const out=integrations?.[kind]?.({systemId:r.systemId,projectId:r.projectId,target:r.environment,artifactDigest:r.releaseDigest,sourceRevision:r.sourceRevision});
      return out?.url&&/^https?:\/\//.test(out.url)?`<a class="ctl-link" href="${esc(out.url)}" target="_blank" rel="noopener noreferrer" title="${esc(out.reason||'Open connected application')}">${esc(label)}${icon('external',14)}</a>`:'';
    };
    function normalizeSelection(){
      ui.controlTab=tab();
      const records=collection(data());
      if(!ui.controlId&&records.length)ui.controlId=records[0].id;
    }
    function go(t,id=null,detail=false){ui.view='control';ui.controlTab=t;ui.controlId=id;ui.controlDetail=detail;ui.controlSearch='';ui.controlFilter='all';ui.controlScenario=false;ui.controlWizard=null;route();render();}
    function findSelected(s){return collection(s).find(r=>r.id===ui.controlId)||(!ui.controlId?collection(s)[0]:null);}
    function panelHeading(label,aside=''){return `<div class="ctl-section-heading"><h3>${esc(label)}</h3>${aside}</div>`;}
    function detailHeading(r,kicker,subtitle){return `<header class="ctl-detail-heading"><button class="ctl-mobile-back" data-action="ctl-back">${icon('chevronRight',14)}Back to list</button><div class="ctl-kicker">${esc(kicker)}</div><div class="ctl-detail-title"><h2>${esc(r.name)}</h2>${state(r.status)}</div><p>${esc(subtitle||'')}</p></header>`;}
    function journal(s,recordId,max=7){
      const events=s.events.filter(e=>!recordId||e.recordId===recordId).slice(-max).reverse();
      return `<div class="ctl-journal">${events.map(e=>`<div class="ctl-event"><span class="ctl-event-icon ${esc(e.tone||'muted')}">${icon(/fail|block|stale/.test(e.type)?'warning':/complete|observed|clear/.test(e.type)?'check':'activity',14)}</span><div><strong>${esc(e.title)}</strong><p>${esc(e.detail)}</p><small>${esc(e.environment||system(e.systemId))} · #${e.sequence}</small></div><time>${when(e.at)}</time></div>`).join('')||'<p class="ctl-note">No events for this selection yet. Commands append an ordered record here.</p>'}</div>`;
    }
    function resourceDetail(r,s){
      if(!r)return empty('Select a resource','Choose an owned resource in the current scope to inspect its observed state.');
      const fields=[...new Set([...Object.keys(r.desired||{}),...Object.keys(r.observed||{})])];
      const diff=r.diff||fields.filter(k=>JSON.stringify(r.desired?.[k])!==JSON.stringify(r.observed?.[k])).map(field=>({field,desired:r.desired[field],observed:r.observed[field]}));
      const display=v=>typeof v==='object'?JSON.stringify(v):String(v??'—');
      return `${detailHeading(r,`${r.kind} / ${r.environment}`,system(r.systemId))}<div class="ctl-detail-body">
        <div class="ctl-observation ${color(r.status)}">${icon(r.status==='unknown'?'eye':diff.length?'warning':'circleCheck',20)}<div><strong>${r.status==='unknown'?'Resolve the provider outcome before mutating':r.status==='blocked'?'Mutation is held by the current resource authority':diff.length?`${diff.length} field${diff.length===1?' differs':'s differ'} from desired state`:'Observed state matches the authorized definition'}</strong><p>${esc(r.conflict?.reason||r.notes||'The resource owner controls admission; observations never grant clearance.')}</p></div></div>
        <div class="ctl-fact-strip"><div><span>Observed</span><strong>${age(s.time,r.observedAt)}</strong></div><div><span>State serial</span><strong class="ctl-mono">${r.stateSerial}</strong></div><div><span>Ownership</span><strong class="ctl-mono">g${r.ownershipGeneration}</strong></div></div>
        <section class="ctl-section">${panelHeading('Desired / observed',state(diff.length?'drifted':'ready',diff.length?'Change review required':'Matched'))}<div class="ctl-diff-wrap"><table class="ctl-diff"><thead><tr><th>Field</th><th>Desired</th><th>Observed</th></tr></thead><tbody>${fields.map(k=>{const changed=diff.some(d=>d.field===k);return `<tr class="${changed?'changed':''}"><th>${esc(k)}</th><td><code>${esc(display(r.desired?.[k]))}</code></td><td><code>${esc(display(r.observed?.[k]))}</code>${changed?'<span class="ctl-diff-marker">DIFF</span>':''}</td></tr>`;}).join('')}</tbody></table></div></section>
        <section class="ctl-section">${panelHeading('Mutation authority',r.protected?`<span class="ctl-subtle">${icon('lock',13)}Deletion protected</span>`:'')}<dl class="ctl-facts">${fact('Owner',esc(r.owner))}${fact('Physical identity',`<code class="ctl-wrap">${esc(r.physicalId)}</code>`)}${fact('Provider',esc(r.provider))}${fact('Dependencies',esc((r.dependencies||[]).join(', ')||'No prerequisite resources'))}${r.conflict?fact('Competing owner',`<span class="red">${esc(r.conflict.owner)}</span>`):''}</dl></section>
        <section class="ctl-section">${panelHeading('Observation journal')}${journal(s,r.id,5)}</section>
      </div><footer class="ctl-command-bar"><div><span class="ctl-subtle">${icon('shield',14)}${r.protected?'Protected resource':'Review before mutation'}</span></div><div>${commandButton('Observe again','resource.observe',r.id)}${commandButton('Prepare change plan','resource.plan',r.id,true,r.status==='unknown'||!!r.conflict)}</div></footer>`;
    }
    function planDetail(p,s){
      if(!p)return empty('Select a change plan','Each plan is bound to a target, release and state snapshot.');
      const stale=p.stateSerial!==p.currentStateSerial||p.status==='stale';
      const canApprove=p.status==='awaiting_clearance'&&p.artifactVerified&&!stale;
      const canApply=p.status==='approved'&&p.clearance?.status==='granted'&&!stale;
      const changes=p.changes||[];
      const counts=['create','update','replace','delete'].map(k=>({kind:k,count:changes.filter(c=>c.operation===k).length}));
      return `${detailHeading(p,`${p.environment} / target-specific change`,system(p.systemId))}<div class="ctl-detail-body">
        <div class="ctl-observation ${color(p.status)}">${icon(stale?'clock':p.status==='failed'?'warning':'shield',20)}<div><strong>${esc(p.reason||title(p.status))}</strong><p>${stale?'The admitted state changed. Replan and obtain fresh clearance.':p.effects==='applied'?'Applied effects are retained. Recovery is a new operation with separate authorization.':p.status==='unknown'?'Read the provider outcome back. A retry could duplicate effects.':'Clearance authorizes these exact inputs and is consumed once.'}</p></div></div>
        <div class="ctl-change-counts">${counts.map(x=>`<div class="${x.kind}"><strong>${x.count}</strong><span>${x.kind}</span></div>`).join('')}</div>
        <section class="ctl-section">${panelHeading('Four distinct records')}<div class="ctl-identity-grid"><div><span>Flight plan definition</span><strong>Standalone change scenario</strong><small>No flight-run binding asserted</small></div><div><span>Release manifest</span>${code(p.releaseDigest)}</div><div><span>Resource change plan</span>${code(p.subjectDigest)}</div><div><span>Health observation</span><strong>Collected at rollout</strong><small>Separate from entry clearance</small></div></div><dl class="ctl-facts ctl-facts-compact">${fact('Source revision',code(p.sourceRevision))}${fact('State precondition',`<strong class="${stale?'amber':''}">serial ${p.stateSerial} <small>/ current ${p.currentStateSerial}</small></strong>`)}${fact('Provider revision',esc(p.providerRevision))}${fact('Policy revision',esc(p.policyRevision))}${fact('Artifact bytes',state(p.artifactVerified?'pass':'fail',p.artifactVerified?'Digest verified in scenario':'Integrity check failed'))}</dl></section>
        <section class="ctl-section">${panelHeading('Planned resource changes',`<span class="ctl-subtle">${changes.length} operation${changes.length===1?'':'s'}</span>`)}<div class="ctl-changes">${changes.map(c=>`<article class="ctl-change"><span class="ctl-change-symbol ${esc(c.operation)}">${{create:'+',update:'~',replace:'↻',delete:'−'}[c.operation]||'~'}</span><div><strong>${esc(c.name)}</strong><p>${esc(c.reason||c.operation)}</p><div class="ctl-change-values"><code>${esc(c.field)}: ${esc(typeof c.before==='object'?JSON.stringify(c.before):c.before??'∅')}</code><span>to</span><code>${esc(typeof c.after==='object'?JSON.stringify(c.after):c.after??'∅')}</code></div></div><span class="ctl-subtle ${c.reversible?'':'amber'}">${c.reversible?'Reversible':'Forward repair'}</span></article>`).join('')||'<p class="ctl-note">No resource changes in this plan.</p>'}</div></section>
        <section class="ctl-section">${panelHeading('Clearance',state(p.clearance?.status||'pending'))}<dl class="ctl-facts">${fact('Bound subject',code(p.clearance?.subjectDigest||p.subjectDigest))}${fact('Reviewer',esc(p.clearance?.actor||'Awaiting current authorization'))}${fact('Validity',p.clearance?.consumedAt!=null?`Consumed ${when(p.clearance.consumedAt)}`:p.clearance?.expiresAt?`${Math.max(0,Math.ceil(p.clearance.expiresAt-s.time))}s remaining`:'Not granted')}</dl></section>
        ${p.operation?`<section class="ctl-section">${panelHeading('Execution readback',state(p.operation.status||p.status))}${progress(p.operation.progress)}<dl class="ctl-facts ctl-facts-compact">${fact('Operation',code(p.operation.id))}${fact('Effects',state(p.effects,title(p.effects)))}${fact('Receipt',p.operation.receipt?`<code class="ctl-wrap">${esc(typeof p.operation.receipt==='object'?JSON.stringify(p.operation.receipt):p.operation.receipt)}</code>`:'Awaiting observed result')}</dl></section>`:''}
        <div class="ctl-inline-links">${link('verify',p,'Open Verify')}${link('dataflare',p,'Open Dataflare')}<button class="ctl-link" data-action="ctl-scenario" aria-expanded="${!!ui.controlScenario}">${icon('flag',14)}Scenario controls</button></div>
        ${ui.controlScenario?`<section class="ctl-scenario"><strong>Exercise the guardrails</strong><p>These controls alter only this browser scenario.</p><div>${commandButton('Advance state','plan.invalidate',p.id,false,['applying','succeeded','recovered'].includes(p.status))}${commandButton(p.artifactVerified?'Mismatch artifact':'Verify artifact','plan.artifact',p.id,false,['applying','unknown','succeeded','recovered'].includes(p.status),`data-valid="${!p.artifactVerified}"`)}${commandButton('Lose next response','plan.scenario',p.id,false,['applying','unknown','succeeded','recovered'].includes(p.status),'data-mode="lost_response"')}${commandButton('Partial apply failure','plan.scenario',p.id,false,['applying','unknown','succeeded','recovered'].includes(p.status),'data-mode="partial_failure"')}</div></section>`:''}
        <section class="ctl-section">${panelHeading('Plan journal')}${journal(s,p.id,5)}</section>
      </div><footer class="ctl-command-bar"><div>${state(p.artifactVerified?'pass':'fail',p.artifactVerified?'Artifact integrity checked':'Artifact integrity blocked')}</div><div>${['stale','awaiting_clearance','blocked','failed'].includes(p.status)&&p.effects==='none'?commandButton('Replan','plan.prepare',p.id):''}${p.status==='unknown'?commandButton('Read back outcome','plan.readback',p.id,true):p.status==='failed'&&p.effects!=='none'?btn('Open recovery','ctl-open-recovery',`data-id="${esc(p.id)}"`,true):p.status==='approved'?commandButton('Apply cleared plan','plan.apply',p.id,true,!canApply):['awaiting_clearance','stale','blocked'].includes(p.status)?commandButton('Grant clearance','plan.approve',p.id,true,!canApprove):''}</div></footer>`;
    }
    function recoveryDetail(r,s){
      if(!r)return empty('No recovery selected','Effectful failures remain visible until an authorized repair is observed.');
      const original=s.plans.find(p=>p.id===r.planId)||control.get('plans',r.planId);
      return `${detailHeading(r,`${r.environment} / recovery operation`,system(r.systemId))}<div class="ctl-detail-body">
        <div class="ctl-observation ${r.status==='recovered'?'green':'amber'}">${icon(r.status==='recovered'?'circleCheck':'lock',20)}<div><strong>${esc(r.reason||'The environment is fenced until recovery completes.')}</strong><p>Original failure ${esc(r.planId)} remains in the journal. Repair has its own clearance and receipt.</p></div></div>
        <div class="ctl-recovery-route"><div><span>Failed candidate</span>${code(r.candidate)}</div><span class="ctl-recovery-connector">${icon('undo',20)}</span><div><span>Compatible baseline</span>${code(r.baseline)}</div></div>
        <dl class="ctl-facts">${fact('Strategy',esc(r.strategy))}${fact('Compatibility',state(r.compatible?'pass':'blocked',r.compatible?'Data and schema compatible':'Forward-only data changes'))}${fact('Current ownership',`Epoch ${r.currentEpoch}`)}${fact('Observed ownership',`Epoch ${r.observedEpoch}`)}${fact('Original effects',state(original?.effects||'applied',title(original?.effects||'applied')))}</dl>
        <section class="ctl-section">${panelHeading('Recovery sequence',`${Math.round(r.progress||0)}% observed`)}${progress(r.progress,'Recovery observation progress')}<ol class="ctl-steps">${(r.steps||[]).map((step,i)=>`<li class="${color(step.status)}"><span>${['pass','succeeded','complete','recovered'].includes(step.status)?icon('check',15):i+1}</span><div><strong>${esc(step.name)}</strong><p>${esc(step.detail)}</p></div>${state(step.status)}</li>`).join('')}</ol></section>
        <section class="ctl-section">${panelHeading('Recovery clearance',state(r.clearance?.status||'pending'))}<dl class="ctl-facts">${fact('Authority',esc(r.clearance?.actor||'No recovery grant'))}${fact('Subject',code(r.clearance?.subjectDigest))}${fact('Completion',r.completedAt!=null?when(r.completedAt):'Requires observed restoration')}</dl></section>
        <div class="ctl-inline-links">${link('dataflare',r,'Open recovery health')}<button class="ctl-link" data-action="ctl-select-tab" data-tab="plans" data-id="${esc(r.planId)}">${icon('document',14)}Original failed plan</button></div>
        <section class="ctl-section">${panelHeading('Recovery journal')}${journal(s,r.id,6)}</section>
        ${!['running','recovered'].includes(r.status)?`<div class="ctl-scenario ctl-scenario-compact"><span>Scenario control</span>${commandButton('Test incompatible schema','recovery.incompatible',r.id,false,!r.compatible)}</div>`:''}
      </div><footer class="ctl-command-bar"><div>${state(r.status==='recovered'?'ready':'blocked',r.status==='recovered'?'Ownership released after observation':'Original operation remains fenced')}</div><div>${r.status==='needs_plan'?commandButton('Prepare recovery plan','recovery.plan',r.id,true):r.status==='awaiting_clearance'?commandButton('Authorize recovery','recovery.authorize',r.id,true,!r.compatible):r.status==='approved'?commandButton('Execute recovery','recovery.execute',r.id,true,!r.compatible):r.status==='blocked'?commandButton('Re-evaluate recovery','recovery.plan',r.id,false):''}</div></footer>`;
    }
    function listRow(r,s){
      let subtitle='',detail='',glyph='layers';
      if(tab()==='resources'){subtitle=`${r.kind} · ${r.environment}`;detail=system(r.systemId);glyph=/D1|database/i.test(r.kind)?'database':/queue/i.test(r.kind)?'queue':'cloud';}
      if(tab()==='plans'){subtitle=`${r.environment} · serial ${r.stateSerial}`;detail=`${(r.changes||[]).length} resource change${r.changes?.length===1?'':'s'}`;glyph='document';}
      if(tab()==='recovery'){subtitle=`${r.environment} · ${r.strategy}`;detail=system(r.systemId);glyph='undo';}
      if(tab()==='providers'){subtitle=`${r.mode} · ${r.version}`;detail=r.resourceTypes?.join(', ');glyph='plug';}
      return `<button class="ctl-list-row ${r.id===ui.controlId?'selected':''}" data-action="ctl-select" data-id="${esc(r.id)}" ${r.id===ui.controlId?'aria-current="true"':''}><div class="ctl-list-line"><span class="ctl-list-icon">${icon(glyph,17)}</span><strong>${esc(r.name)}</strong></div><span class="ctl-list-sub">${esc(subtitle)}</span><div class="ctl-list-bottom">${state(r.status)}<small>${esc(detail)}</small></div></button>`;
    }
    function filtered(s){const q=String(ui.controlSearch||'').trim().toLowerCase(),filter=ui.controlFilter||'all';return collection(s).filter(r=>(!q||[r.name,r.kind,r.environment,r.owner,r.provider,system(r.systemId),r.id].join(' ').toLowerCase().includes(q))&&(filter==='all'||filter==='attention'&&['drifted','unknown','blocked','failed','stale','needs_plan','awaiting_clearance'].includes(r.status)||filter==='active'&&['applying','running','approved'].includes(r.status)));}
    function split(s){
      const records=filtered(s),selected=findSelected(s);
      const detail=tab()==='resources'?resourceDetail(selected,s):tab()==='plans'?planDetail(selected,s):tab()==='recovery'?recoveryDetail(selected,s):providerDetail(selected,s);
      return `<div class="ctl-split${ui.controlDetail?' detail-open':''}"><aside class="ctl-list-pane" aria-label="${esc(meta[tab()][0])}"><div class="ctl-list-heading"><strong>${esc({resources:'Owned resources',plans:'Target-specific plans',recovery:'Recovery operations',providers:'Deployment paths'}[tab()])}</strong><span>${records.length}</span></div><div class="ctl-list-records">${records.map(r=>listRow(r,s)).join('')||empty('Nothing matches','Try another filter or project scope.')}</div><div class="ctl-list-foot">${icon('shield',14)}${tab()==='providers'?'Workspace capability catalog':'Current project and system scope'}</div></aside><section class="ctl-detail-pane" aria-label="Selected ${tab()==='resources'?'resource':tab()==='plans'?'change plan':tab()==='recovery'?'recovery':'provider'}">${detail}</section></div>`;
    }
    function providerDetail(p,s){
      if(!p)return empty('Select a provider','Inspect ownership and the capabilities available to a flight leg.');
      const wizard=ui.controlWizard?.providerId===p.id?ui.controlWizard:null;
      return `${detailHeading(p,`${p.mode} / ${p.version}`,'Prototype capability catalog · no production qualification')}<div class="ctl-detail-body">
        <div class="ctl-observation ${color(p.status)}">${icon('plug',20)}<div><strong>${esc(p.reason||'Run preflight to inspect this deployment path.')}</strong><p>Each resource and operation needs its own guarantees. ${esc(p.qualification||'Prototype only')}.</p></div></div>
        <section class="ctl-section">${panelHeading('Capability envelope')}<div class="ctl-capabilities">${(p.capabilities||[]).map(c=>`<div><strong>${esc(c.name)}</strong>${state(c.status,c.status==='available'?'Available':c.status==='limited'?'Limited':'Missing')}<p>${esc(c.note)}</p></div>`).join('')}</div></section>
        ${p.preflightProgress!=null?progress(p.preflightProgress,'Provider preflight progress'):''}<section class="ctl-section">${panelHeading('Preflight checks',p.lastChecked!=null?`<span class="ctl-subtle">${age(s.time,p.lastChecked)}</span>`:'')}<div class="ctl-checks">${(p.checks||[]).map(c=>`<div>${state(c.status)}<span><strong>${esc(c.name)}</strong><small>${esc(c.detail)}</small></span></div>`).join('')}</div></section>
        ${wizard?providerWizard(p,wizard):''}
        <section class="ctl-section">${panelHeading('Ownership boundary')}<p class="ctl-copy">${p.mode==='compiler'?'Synthesize immutable manifests, then hand them to the qualified resource owner. Compiling a manifest does not reconcile its deployed resources.':p.mode==='stack owner'?'The stack remains the resource owner until an explicit adoption transfers authority. Native mutations must not compete with it.':p.mode==='release owner'?'Declare whether the chart is rendered into Runway-owned resources or managed as a native release. Hooks and retained resources need observed cleanup.':p.mode==='engine bridge'?'Preserve the pinned engine and existing state backend during migration. Apply the approved saved plan; do not silently create a new one.':'Resolve every logical target to its physical identity. Scope credentials and enforce the current ownership generation at the mutation boundary.'}</p></section>
      </div><footer class="ctl-command-bar"><div><span class="ctl-subtle">${icon('lock',14)}No credentials requested in this prototype</span></div><div>${btn(wizard?'Close setup':'Configure provider','ctl-provider-setup',`data-id="${esc(p.id)}"`)}${commandButton(p.preflightProgress!=null?'Checking capabilities…':'Run scenario preflight','provider.preflight',p.id,true,p.preflightProgress!=null)}</div></footer>`;
    }
    function providerWizard(p,w){
      return `<section class="ctl-setup">${panelHeading('Assisted setup',`<span class="ctl-subtle">Step ${w.step} of 3</span>`)}<div class="ctl-setup-progress">${['Choose boundary','Review permissions','Qualification'].map((label,i)=>`<span class="${w.step>i?'active':''}">${i+1}. ${label}</span>`).join('')}</div>${w.step===1?`<label>Account or cluster label<input id="ctl-provider-account" value="${esc(w.account||'Customer staging account')}" maxlength="80" autocomplete="off"></label><label>Ownership mode<select id="ctl-provider-mode"><option value="${esc(p.mode)}">${esc(p.mode)}</option><option value="observe">Observe only</option></select></label><p>Configuration is a browser-local draft. Credentials are provisioned through the production installer, never this form.</p>`:w.step===2?`<div class="ctl-permission-review"><strong>${esc(w.account)}</strong><p>${esc(w.mode)} · ${esc(p.resourceTypes?.join(', ')||'Selected resource family')}</p><div>${icon('eye',16)}Read inventory and current versions</div><div>${icon('lock',16)}Admit writes only through the current resource owner</div><div>${icon('document',16)}Retain state and operation receipts</div></div><label class="ctl-checkbox"><input id="ctl-provider-ack" type="checkbox" ${w.ack?'checked':''}>I reviewed the ownership boundary for this scenario.</label>`:`<div class="ctl-permission-review"><strong>Run the qualification scenario</strong><p>The model will check declared capabilities. A passing scenario does not qualify a production adapter.</p><dl class="ctl-facts">${fact('Draft account',esc(w.account))}${fact('Ownership',esc(w.mode))}${fact('Credentials','Not collected')}</dl></div>`}<div class="ctl-setup-actions">${w.step>1?btn('Back','ctl-provider-back'):''}${w.step<3?btn('Continue','ctl-provider-next','',true):commandButton('Run scenario preflight','provider.preflight',p.id,true)}</div></section>`;
    }
    function runtime(s){
      const sum=s.summary||{},unknownOperations=s.plans.filter(p=>p.status==='unknown').length;
      return `<div class="ctl-runtime"><div class="ctl-runtime-readouts"><div><span>Active operations</span><strong>${sum.activeOperations||0}</strong><small>Durable operation claims</small></div><div><span>Queue depth</span><strong>${sum.queueDepth||0}</strong><small>Provider concurrency bounded</small></div><div><span>Event delivery lag</span><strong>${sum.eventLagSeconds||0}<em>s</em></strong><small>Outbox runs independently</small></div><div><span>Uncertain outcomes</span><strong class="${unknownOperations?'amber':''}">${unknownOperations}</strong><small>Readback before retry</small></div></div>
        <div class="ctl-runtime-grid"><section class="ctl-panel"><header>${panelHeading('Execution lanes',`<span class="ctl-subtle">Fair scheduling</span>`)}</header><div class="ctl-runner-list">${s.runners.map(r=>`<article class="ctl-runner"><div><strong>${esc(r.name)}</strong>${state(r.status)}</div><p>${esc(r.provider)} · ${esc(r.region)}</p><div class="ctl-runner-cells">${Array.from({length:Math.max(1,r.concurrency)},(_,i)=>`<span class="${i<r.active?'occupied':''}" title="${i<r.active?'Active claim':'Available slot'}"></span>`).join('')}<span>${r.active}/${r.concurrency} active</span></div><dl><div><dt>Queued</dt><dd>${r.queued}</dd></div><div><dt>Oldest</dt><dd>${r.oldestSeconds}s</dd></div><div><dt>Heartbeat</dt><dd>${age(s.time,r.lastHeartbeat)}</dd></div></dl><small>${esc(r.reason)}</small></article>`).join('')}</div><footer class="ctl-panel-footer"><span>Exercise stalled-provider isolation</span><div>${commandButton('Stall a claim','runtime.stall','')}${commandButton('Resume claim','runtime.resume','')}</div></footer></section>
        <section class="ctl-panel ctl-runtime-events"><header>${panelHeading('Ordered event feed',`<span class="ctl-subtle">${s.events.length} retained</span>`)}</header>${journal(s,null,16)}</section></div>
        <section class="ctl-loop-summary"><div>${icon('route',20)}<strong>Promotion</strong><p>Choose the next authorized desired revision.</p></div><div>${icon('refresh',20)}<strong>Reconciliation</strong><p>Continue observing resources after a flight ends.</p></div><div>${icon('activity',20)}<strong>Rollout analysis</strong><p>Measure exposure and hold on uncertain evidence.</p></div></section></div>`;
    }
    const tools = [
      {id:'resources_list',name:'resources_list',description:'Read desired and observed resources in this scope.',kind:'resources',read:true,list:true},
      {id:'resource_get',name:'resource_get',description:'Inspect physical identity, ownership, state and drift.',kind:'resources',read:true},
      {id:'change_plan_get',name:'change_plan_get',description:'Read target-specific changes and the current clearance subject.',kind:'plans',read:true},
      {id:'change_plan_prepare',name:'change_plan_prepare',description:'Replan from current state; prior clearance is not inherited.',kind:'plans',command:'plan.prepare'},
      {id:'change_plan_approve',name:'change_plan_approve',description:'Grant exact-subject clearance after model guardrails pass.',kind:'plans',command:'plan.approve'},
      {id:'change_plan_apply',name:'change_plan_apply',description:'Consume clearance and start a durable local operation.',kind:'plans',command:'plan.apply'},
      {id:'recovery_get',name:'recovery_get',description:'Read the separate recovery operation and retained failure.',kind:'recoveries',read:true},
      {id:'recovery_authorize',name:'recovery_authorize',description:'Authorize a compatible recovery against the current epoch.',kind:'recoveries',command:'recovery.authorize'},
      {id:'events_list',name:'events_list',description:'Read ordered events with durable sequence identities.',kind:'events',read:true,list:true}
    ];
    function mcp(s){
      const tool=tools.find(t=>t.id===ui.controlTool)||tools[0],records=s[tool.kind]||[],selected=ui.controlToolRecord?records.find(x=>x.id===ui.controlToolRecord):records[0];
      const args=tool.list?scope():{id:selected?.id||''};
      return `<div class="ctl-mcp"><aside class="ctl-tool-list"><div class="ctl-list-heading"><strong>Command contract</strong><span>${tools.length}</span></div>${tools.map(t=>`<button class="${tool.id===t.id?'selected':''}" data-action="ctl-tool" data-id="${t.id}"><span>${icon(t.read?'eye':'code',16)}<code>${t.name}</code></span><small>${esc(t.description)}</small><em>${t.read?'Read':'Mutate local model'}</em></button>`).join('')}</aside><section class="ctl-tool-detail"><header><div class="ctl-kicker">LOCAL CONTRACT EXPLORER</div><h2><code>${tool.name}</code></h2><p>${esc(tool.description)}</p></header><div class="ctl-tool-call"><div class="ctl-observation blue">${icon('code',20)}<div><strong>Same command authority as the UI</strong><p>This explorer executes against browser-local state. A remote MCP server is not connected.</p></div></div>${!tool.list?`<label>Target<select id="ctl-tool-record">${records.map(r=>`<option value="${esc(r.id)}" ${r.id===selected?.id?'selected':''}>${esc(r.name||r.id)} · ${esc(r.environment||'')}</option>`).join('')}</select></label>`:''}<label>Arguments<pre class="ctl-code">${esc(JSON.stringify(args,null,2))}</pre></label><div class="ctl-inline-links">${btn(tool.read?'Read local state':'Run local command','ctl-tool-run','',true,!tool.list&&!selected)}<span class="ctl-subtle">${icon('shield',14)}No actor, receipt or policy override arguments</span></div><section class="ctl-section">${panelHeading('Structured result',ui.controlToolResult?`<span class="ctl-subtle">${when(ui.controlToolAt)}</span>`:'')}<pre class="ctl-code ctl-tool-output">${esc(ui.controlToolResult?JSON.stringify(ui.controlToolResult,null,2):'Run a tool to inspect its result.')}</pre></section></div></section></div>`;
    }
    function content(s){return tab()==='runtime'?runtime(s):tab()==='mcp'?mcp(s):split(s);}
    function counts(s){return `<span>${fmt(s.resources.length)} resource${s.resources.length===1?'':'s'}</span><span class="${s.summary?.drifted?'amber':''}">${s.summary?.drifted||0} drifted</span><span class="${s.summary?.unknown?'amber':''}">${s.summary?.unknown||0} unknown</span><span>${s.summary?.activeOperations||0} operation${s.summary?.activeOperations===1?'':'s'}</span>`;}
    function view(){normalizeSelection();const s=data(),t=tab();return `<div class="ctl-workspace"><header class="ctl-page-header"><div><div class="ctl-kicker">FLIGHTDECK / OPERATIONS</div><h1>${meta[t][0]}</h1><p>${meta[t][1]}</p></div><div class="ctl-header-side"><span class="ctl-simulation">${icon('play',13)}Scenario mode</span><button class="ctl-link" data-action="ctl-reset-review">Reset scenario</button></div></header><nav class="ctl-tabs" aria-label="Operations workspaces">${tabs.map(([id,label,glyph])=>`<button data-action="ctl-tab" data-id="${id}" class="${t===id?'active':''}" ${t===id?'aria-current="page"':''}>${icon(glyph,16)}${label}</button>`).join('')}</nav>${ui.controlResetConfirm?`<div class="ctl-reset-confirm"><div><strong>Reset the operations scenario?</strong><p>This restores resources, change plans, recoveries and local event history. Other workspaces stay as they are.</p></div><div>${btn('Cancel','ctl-reset-cancel')}${btn('Reset local scenario','ctl-reset-confirm','',true)}</div></div>`:''}<div class="ctl-toolbar">${!['runtime','mcp'].includes(t)?`<label class="ctl-search">${icon('search',16)}<input id="ctl-search" type="search" placeholder="Search ${t==='recovery'?'recoveries':t}…" aria-label="Search ${t}" value="${esc(ui.controlSearch||'')}" autocomplete="off"></label>${t!=='providers'?`<div class="ctl-filters" aria-label="Record filters">${[['all','All'],['attention','Needs action'],['active','In progress']].map(([id,label])=>`<button class="${(ui.controlFilter||'all')===id?'active':''}" data-action="ctl-filter" data-id="${id}" aria-pressed="${(ui.controlFilter||'all')===id}">${label}</button>`).join('')}</div>`:''}`:`<span class="ctl-subtle">${icon('lock',14)}${t==='runtime'?'Workspace runners · scoped event feed':'Scoped reads and guarded mutations'}</span>`}<div class="ctl-toolbar-counts" id="ctl-counts">${counts(s)}</div></div><div id="ctl-main" class="ctl-main">${content(s)}</div><footer class="ctl-workspace-footer"><span>${icon('shield',13)}${s.summary?.authority||'Browser-local simulation'}</span><span>Provider effects and measurements are simulated</span></footer></div>`;}
    function refresh(){
      if(ui.view!=='control')return;
      const s=data(),container=document.getElementById('ctl-main');
      const selectors=['.ctl-detail-pane','.ctl-list-records','.ctl-tool-list','.ctl-tool-detail','.ctl-runtime','.ctl-runtime-events .ctl-journal','.ctl-tool-output'];
      const scroll=selectors.map(selector=>{const el=container?.querySelector(selector);return {selector,top:el?.scrollTop||0,left:el?.scrollLeft||0};});
      setHTML('ctl-counts',counts(s));setHTML('ctl-main',content(s));
      for(const saved of scroll){const el=container?.querySelector(saved.selector);if(el){el.scrollTop=saved.top;el.scrollLeft=saved.left;}}
    }
    function runCommand(command,id,extra={}){
      const kind=command.startsWith('resource.')?'resources':command.startsWith('plan.')?'plans':command.startsWith('recovery.')?'recoveries':null;
      if(kind&&!data()[kind].some(record=>record.id===id)){
        const result={ok:false,reason:'This target is unavailable in the current scope. Select a visible record before running a command.'};
        ui.controlLastResult=result;toast(result.reason);return result;
      }
      const result=control.command(command,{...(id?{id}:{}),...extra});
      ui.controlLastResult=result;
      toast(result.reason||(result.ok?'Scenario command accepted.':'Command blocked.'));
      if(result.ok&&command==='resource.plan'&&result.record?.id){go('plans',result.record.id,true);return result;}
      if(result.ok&&command==='provider.preflight')ui.controlWizard=null;
      refresh();return result;
    }
    function act(action,el){
      if(!action.startsWith('ctl-'))return false;
      const d=el.dataset||{};
      if(action==='ctl-tab'){go(d.id);return true;}
      if(action==='ctl-select-tab'){go(d.tab,d.id,true);return true;}
      if(action==='ctl-select'){ui.controlId=d.id;ui.controlDetail=true;ui.controlScenario=false;ui.controlWizard=null;route();render();return true;}
      if(action==='ctl-back'){ui.controlDetail=false;render();return true;}
      if(action==='ctl-filter'){ui.controlFilter=d.id;refresh();return true;}
      if(action==='ctl-scenario'){ui.controlScenario=!ui.controlScenario;refresh();return true;}
      if(action==='ctl-command'){runCommand(d.command,d.id,{...(d.mode?{mode:d.mode}:{}),...(d.valid?{valid:d.valid==='true'}:{})});return true;}
      if(action==='ctl-open-recovery'){const r=data().recoveries.find(x=>x.planId===d.id);if(r)go('recovery',r.id,true);else toast('Recovery is not available until the effectful failure has been observed.');return true;}
      if(action==='ctl-reset-review'){ui.controlResetConfirm=true;render();return true;}
      if(action==='ctl-reset-cancel'){ui.controlResetConfirm=false;render();return true;}
      if(action==='ctl-reset-confirm'){control.reset();ui.controlResetConfirm=false;ui.controlId=null;ui.controlDetail=false;ui.controlToolResult=null;ui.controlToolRecord=null;route();render();toast('Operations scenario restored.');return true;}
      if(action==='ctl-provider-setup'){ui.controlWizard=ui.controlWizard?null:{providerId:d.id,step:1,account:'Customer staging account',mode:control.get('providers',d.id)?.mode,ack:false};refresh();return true;}
      if(action==='ctl-provider-next'){
        const w=ui.controlWizard;if(!w)return true;
        if(w.step===1){w.account=document.getElementById('ctl-provider-account')?.value.trim()||'';w.mode=document.getElementById('ctl-provider-mode')?.value;if(!w.account){toast('Give this scenario account a label.');return true;}}
        if(w.step===2&&!w.ack){toast('Review and acknowledge the ownership boundary before continuing.');return true;}
        w.step=Math.min(3,w.step+1);refresh();return true;
      }
      if(action==='ctl-provider-back'){if(ui.controlWizard)ui.controlWizard.step=Math.max(1,ui.controlWizard.step-1);refresh();return true;}
      if(action==='ctl-tool'){ui.controlTool=d.id;ui.controlToolRecord=null;ui.controlToolResult=null;refresh();return true;}
      if(action==='ctl-tool-run'){
        const s=data(),t=tools.find(x=>x.id===ui.controlTool)||tools[0],records=s[t.kind]||[],r=ui.controlToolRecord?records.find(x=>x.id===ui.controlToolRecord):records[0];
        if(t.read)ui.controlToolResult={ok:true,simulated:true,scope:scope(),...(t.list?{records}:{record:r||null})};
        else if(r)ui.controlToolResult=control.command(t.command,{id:r.id});
        else ui.controlToolResult={ok:false,reason:'No target is available in the current scope.'};
        ui.controlToolAt=s.time;refresh();return true;
      }
      return false;
    }
    function input(event){if(event.target.id==='ctl-search'){ui.controlSearch=event.target.value;refresh();return true;}if(event.target.id==='ctl-provider-account'&&ui.controlWizard){ui.controlWizard.account=event.target.value;return true;}return false;}
    function change(event){if(event.target.id==='ctl-provider-ack'&&ui.controlWizard){ui.controlWizard.ack=event.target.checked;return true;}if(event.target.id==='ctl-provider-mode'&&ui.controlWizard){ui.controlWizard.mode=event.target.value;return true;}if(event.target.id==='ctl-tool-record'){ui.controlToolRecord=event.target.value;ui.controlToolResult=null;refresh();return true;}return false;}
    return {view,refresh,act,input,change,normalizeSelection};
  };
})(typeof window==='undefined'?globalThis:window);
