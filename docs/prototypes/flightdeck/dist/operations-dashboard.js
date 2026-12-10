(function (root) {
  'use strict';

  root.RunwayDashboard = root.FlightdeckDashboard = function (ctx) {
    const {ui,catalog,flightPlans,builds,store,esc,icon,fmt,setHTML} = ctx;
    const terminal = new Set(['succeeded','failed','cancelled','rolled_back']);
    const names = {succeeded:'Succeeded',failed:'Failed',running:'Running',waiting:'Queued',awaiting_clearance:'Awaiting clearance',held:'Held',cancelled:'Cancelled',canceled:'Cancelled',rolled_back:'Recovered',rolling_back:'Recovering',reconciling:'Reconciling',unknown:'Outcome unknown',needs_approval:'Needs clearance',checking:'Collecting evidence',approved:'Cleared',inconclusive:'Inconclusive',stale:'Stale',rejected:'Rejected',pass:'Passed',passed:'Passed',pending:'Observing',observing:'Observing',degraded:'Degraded',paused:'Held',recovering:'Recovering',recovered:'Recovered',stable:'Stable'};
    const name = s => names[s] || String(s || 'Waiting').replace(/[_-]/g,' ').replace(/^./,x=>x.toUpperCase());
    const tone = s => ['succeeded','pass','passed','approved','recovered','stable'].includes(s)?'green':['failed','rejected','degraded'].includes(s)?'red':['held','awaiting_clearance','needs_approval','inconclusive','stale','unknown','paused'].includes(s)?'amber':['running','checking','observing','pending','rolling_back','recovering','reconciling'].includes(s)?'blue':'neutral';
    const state = (s,override) => `<span class="dash-status ${tone(s)}">${icon(['succeeded','pass','passed','recovered','stable'].includes(s)?'check':['failed','rejected','degraded'].includes(s)?'warning':['held','awaiting_clearance','needs_approval','inconclusive','stale','unknown','paused'].includes(s)?'shield':['running','checking','observing','pending','rolling_back','recovering','reconciling'].includes(s)?'activity':'circle',14)}${esc(override||name(s))}</span>`;
    const scope = () => ({...(ui.projectId&&ui.projectId!=='all'?{projectId:ui.projectId}:{}),...(ui.systemId&&ui.systemId!=='all'?{systemId:ui.systemId}:{})});
    const query = () => String(ui.dashboardSearch||'').trim().toLowerCase();
    const match = (...values) => !query() || values.flat(3).filter(v=>v!=null).join(' ').toLowerCase().includes(query());
    const systemName = id => catalog.system(id)?.name || id;
    const short = (value,n=8) => String(value||'').replace(/^sha256:/,'').slice(0,n);
    const duration = n => {n=Math.max(0,Math.floor(n||0));return n<60?`${n}s`:n<3600?`${Math.floor(n/60)}m ${String(n%60).padStart(2,'0')}s`:`${Math.floor(n/3600)}h ${Math.floor(n%3600/60)}m`;};
    const age = n => n<1?'Just now':`${duration(n)} ago`;
    const action = (label,actionName,attrs='',style='') => `<button class="dash-link ${style}" data-action="${actionName}" ${attrs}>${esc(label)}</button>`;
    const legAttrs = (r,l,tab='overview') => `data-run-id="${esc(r.id)}" data-leg-id="${esc(l.id)}" data-tab="${esc(tab)}"`;
    const depsPassed = (r,l) => (l.dependsOn||[]).every(id=>r.legs.find(p=>p.id===id)?.status==='succeeded');
    const contextFor = (r,l) => {
      const source=r.sourcePackages?.find(p=>p.commit===r.sourceRevision),failed=l?.components?.find(c=>c.status==='failed'),check=l?.clearance?.checks?.find(c=>['failed','fail'].includes(c.status));
      return {projectId:r.projectId,systemId:r.systemId,runId:r.id,flightRunId:r.id,planId:r.planId,legId:l?.id,sourceRevision:r.sourceRevision,revision:r.sourceRevision,repository:source?.repository,root:source?.path,ref:source?.ref,artifactDigest:r.artifact?.digest,target:l?.target,attempt:l?.attempt,status:l?.status,reason:failed?.receipt?.reason||l?.failure?.reason||check?.reason,checkId:failed?.id||check?.id,checkName:failed?.name||check?.name};
    };
    const buildContext = b => {
      const v=b.verification||{},verificationFailed=v.status==='failed',check=(v.checks||[]).find(c=>['failed','fail'].includes(c.status)),target=(b.targets||[]).find(t=>t.status==='failed'),errors=(b.logs||[]).filter(l=>l.level==='error'),targetError=errors.filter(l=>l.targetId===target?.id&&l.targetId).at(-1),verifyError=errors.filter(l=>l.stage==='verify').at(-1);
      const reason=verificationFailed?(check?.reason||v.reason||verifyError?.message):(targetError?.message||target?.reason||(typeof b.failure==='string'?b.failure:b.failure?.message)||b.failureReason||errors.at(-1)?.message);
      return {projectId:b.projectId,systemId:b.systemId,buildId:b.id,repository:b.repository,root:b.root,ref:b.ref,sourceRevision:b.revision,revision:b.revision,verificationId:v.id,manifestDigest:v.subjectDigest||b.manifestDigest,artifactDigest:b.artifactDigests?.length===1?b.artifactDigests[0]:undefined,attempt:b.attempt,status:verificationFailed?'failed':b.status,reason,checkId:verificationFailed?check?.id:target?.id,checkName:verificationFailed?check?.name:target?.name};
    };
    const releaseContext = r => ({projectId:r.meta.projectId,systemId:r.meta.systemId,deploymentId:r.meta.releaseId,releaseId:r.id,buildId:r.meta.buildId,artifactDigest:r.snapshot.rollout.greenArtifact,target:r.meta.environment});
    function external(kind,context,label,style='') {
      const result=ctx.integrations?.[kind]?.(context);
      if(!result?.url || !/^https?:\/\//i.test(result.url))return '';
      return `<a class="dash-link dash-external ${style}" href="${esc(result.url)}" target="_blank" rel="noopener noreferrer" title="${esc(result.reason||result.label||label)}">${esc(label||result.label||kind)}${icon('external',13)}</a>`;
    }
    function activeLeg(r) {
      return r.legs.find(l=>['unknown','reconciling','rolling_back'].includes(l.status))
        || r.legs.find(l=>l.status==='failed'&&l.rollback?.status!=='recovered')
        || r.legs.find(l=>l.clearance?.status==='needs_approval')
        || r.legs.find(l=>l.status==='running')
        || r.legs.find(l=>l.status==='awaiting_clearance')
        || r.legs.find(l=>l.status==='rolled_back')
        || r.legs.find(l=>l.status==='waiting'&&depsPassed(r,l))
        || r.legs.at(-1);
    }
    function supersededTarget(r,l,runs) {
      return runs.some(other=>other.id!==r.id&&other.systemId===r.systemId&&other.legs.some(next=>next.kind==='deploy'&&next.target===l.target&&next.status==='succeeded'&&(next.completedAt||0)>(l.completedAt??l.startedAt??0)));
    }
    function runtimeIssue(health) {
      if(!health?.isCurrent||health.observedAt==null||health.status==='unavailable')return null;
      const metrics=health.metrics||[];
      if(health.status==='fail'&&metrics.some(m=>m.verdict==='fail'&&m.samples>=m.requiredSamples&&m.windowSeconds>=m.requiredWindowSeconds))return 'fail';
      if(health.status==='stale')return 'stale';
      if(health.status==='inconclusive'&&health.scenario==='low'&&metrics.some(m=>m.samples>0&&m.samples<m.requiredSamples&&m.windowSeconds>=m.requiredWindowSeconds))return 'low';
      return null;
    }
    function snapshot() {
      const s=scope(), allRuns=flightPlans.runs(s), allPlans=flightPlans.plans(s), allBuilds=builds.list(s), allReleases=store.catalog(s);
      const latestByPlan=new Map();for(const r of allRuns)if(!latestByPlan.has(r.planId))latestByPlan.set(r.planId,r.id);
      const currentRuns=allRuns.filter(r=>latestByPlan.get(r.planId)===r.id||!terminal.has(r.status)||r.legs.some(l=>l.kind==='deploy'&&l.status==='failed'&&l.rollback?.status!=='recovered'&&!supersededTarget(r,l,allRuns)));
      const runs=allRuns.filter(r=>match(systemName(r.systemId),r.planName,r.id,r.owner,r.sourceRevision,r.sourcePackages.map(x=>[x.repository,x.ref]),r.legs.map(l=>[l.name,l.target,l.status])));
      const current=currentRuns.filter(r=>runs.some(v=>v.id===r.id));
      const planList=allPlans.filter(p=>match(systemName(p.systemId),p.name,p.id,p.owner,p.sourcePackages.map(x=>[x.repository,x.ref]),p.legs.map(l=>[l.name,l.target])));
      const buildList=allBuilds.filter(b=>match(b.id,b.systemName,b.repository,b.root,b.ref,b.revision,b.owner,b.title,b.verification?.reason));
      const latestBuilds=new Map();for(const b of allBuilds){const key=[b.systemId,b.repository,b.root,b.ref].join('|');if(!latestBuilds.has(key))latestBuilds.set(key,b.id);}
      const releaseList=allReleases.filter(r=>match(r.id,r.meta.system,r.meta.releaseId,r.meta.environment,r.meta.owner,r.meta.changeTitle,r.decision.title,r.decision.reason));
      const runtimeHealth=[];
      if(ctx.healthMonitor?.snapshot)for(const r of runs)for(const l of r.legs){
        if(l.kind!=='deploy'||l.startedAt==null||['unknown','reconciling','rolling_back','cancelled'].includes(l.status))continue;
        const health=ctx.healthMonitor.snapshot(r,l);
        if(!health?.isCurrent||health.observedAt==null||health.status==='unavailable')continue;
        const issue=runtimeIssue(health);
        runtimeHealth.push({run:r,leg:l,health,issue});
        if(issue&&!current.some(value=>value.id===r.id))current.push(r);
      }
      const alerts=[];
      for(const r of current){
        let hasLegIssue=false;
        for(const l of r.legs){
          const c=l.clearance,base={id:`flight:${r.id}:${l.id}`,recordType:'flight',run:r,leg:l,systemId:r.systemId,system:systemName(r.systemId),target:l.target,at:l.completedAt??c?.startedAt??r.createdAt,sourceContext:contextFor(r,l)};
          if(l.status==='failed'&&l.rollback?.status!=='recovered'&&!(l.kind==='deploy'&&supersededTarget(r,l,allRuns))){
            const failure=l.components.find(x=>x.status==='failed');
            alerts.push({...base,kind:l.kind==='build'?'ci':'deployment',priority:l.kind==='build'?3:0,tone:'red',icon:l.kind==='build'?'cpu':'warning',title:l.kind==='build'?'Build failed':`${l.name} failed`,reason:failure?`${failure.name} · ${failure.receipt?.reason||'Observed failure'}`:l.failure?.reason||'A required component failed.',action:l.kind==='build'?'Build logs':'Inspect deployment',tab:l.kind==='build'?'logs':'overview'});hasLegIssue=true;
          }else if(l.status==='unknown'){
            alerts.push({...base,kind:'deployment',priority:0,tone:'amber',icon:'warning',title:'Outcome needs reconciliation',reason:l.unknown?.reason||'Confirm the provider outcome before another attempt.',action:'Inspect outcome',tab:'overview'});hasLegIssue=true;
          }else if(c?.consumedAt==null&&depsPassed(r,l)&&!['cancelled','rolled_back'].includes(r.status)&&!['succeeded','failed','rolling_back','reconciling'].includes(l.status)){
            if(c?.status==='needs_approval'){alerts.push({...base,kind:'clearance',priority:2,tone:'amber',icon:'shield',title:`Clearance to ${l.name}`,reason:`${c.checks.filter(x=>x.status==='pass').length}/${c.checks.length} checks passed · ${Math.max(0,(c.requiredApprovals||1)-(c.approvals?.length||0))} review${(c.requiredApprovals||1)-(c.approvals?.length||0)===1?'':'s'} needed`,action:'Review clearance',tab:'evidence'});hasLegIssue=true;}
            else if(['stale','inconclusive','rejected','failed'].includes(c?.status)){alerts.push({...base,kind:'evidence',priority:c.status==='rejected'||c.status==='failed'?3:4,tone:c.status==='rejected'||c.status==='failed'?'red':'amber',icon:'clock',title:c.status==='stale'?'Clearance evidence expired':c.status==='rejected'?'Clearance rejected':'Clearance is blocked',reason:c.reason||'Refresh and inspect the required evidence.',action:'Inspect evidence',tab:'evidence'});hasLegIssue=true;}
          }
        }
        if(r.status==='held'&&!hasLegIssue)alerts.push({id:`flight:${r.id}:held`,recordType:'flight',run:r,systemId:r.systemId,system:systemName(r.systemId),target:'Flight held',kind:'held',priority:5,tone:'amber',icon:'pause',title:'Flight is held',reason:r.holdReason||'Review the flight before resuming.',action:'Review flight',at:r.createdAt});
      }
      for(const {run:r,leg:l,health,issue} of runtimeHealth){
        if(!issue||alerts.some(a=>a.run?.id===r.id&&a.leg?.id===l.id))continue;
        alerts.push({id:`health:${r.id}:${l.id}`,recordType:'flight',run:r,leg:l,systemId:r.systemId,system:systemName(r.systemId),target:l.target,kind:issue==='fail'?'deployment':'evidence',priority:issue==='fail'?1:4,tone:issue==='fail'?'red':'amber',icon:issue==='fail'?'activity':'clock',title:issue==='fail'?'Runtime health failed':issue==='stale'?'Runtime metrics are stale':'Runtime coverage is low',reason:issue==='stale'?`Last observation ${duration(health.freshnessSeconds)} ago · current health is unverified.`:issue==='low'?`${health.requests} requests observed · the runtime policy needs more samples.`:health.reason,action:'Inspect runtime health',tab:'health',at:health.observedAt,sourceContext:{...contextFor(r,l),artifactDigest:health.artifactDigest,status:health.status,reason:health.reason}});
      }
      for(const b of buildList){
        if(latestBuilds.get([b.systemId,b.repository,b.root,b.ref].join('|'))!==b.id)continue;
        if(b.status!=='failed'&&b.verification?.status!=='failed')continue;
        const verify=b.verification?.status==='failed',failed=b.targets.find(t=>t.status==='failed');
        alerts.push({id:`build:${b.id}`,recordType:'build',build:b,systemId:b.systemId,system:b.systemName,target:b.ref,kind:'ci',priority:verify?3:4,tone:'red',icon:verify?'verify':'cpu',title:verify?'CI verification failed':'Build failed',reason:verify?(b.verification.reason||'Required Verify assertions failed.'):(b.logs?.findLast?.(l=>l.level==='error'&&l.targetId)?.message||`${failed?.name||'Build target'} did not produce a valid output.`),action:verify?'Inspect failed checks':'Build logs',tab:verify?'verification':'logs',sourceContext:buildContext(b),at:b.finishedAt||b.createdAt});
      }
      for(const r of releaseList){
        if(r.meta.readOnly||['recovering','recovered','stable'].includes(r.decision.phase))continue;
        const d=r.decision,base={id:`release:${r.id}`,recordType:'release',release:r,systemId:r.meta.systemId,system:r.meta.system,target:r.meta.environment,at:0,sourceContext:releaseContext(r)};
        if(d.verdict==='fail')alerts.push({...base,kind:'deployment',priority:1,tone:'red',icon:'activity',title:'Rollout health failed',reason:d.reason,action:'Health & recovery',tab:'diagnostics'});
        else if(d.verdict==='inconclusive')alerts.push({...base,kind:'evidence',priority:5,tone:'amber',icon:'clock',title:r.sourceMode==='stale'?'Metrics are stale':'More traffic needed',reason:r.sourceMode==='stale'?`Last observation ${duration(r.freshnessSeconds)} ago · promotion is held.`:d.reason,action:'Inspect health',tab:'diagnostics'});
        else if(d.canAdvance)alerts.push({...base,kind:'clearance',priority:4,tone:'amber',icon:'shield',title:'Exposure is ready to advance',reason:`Current stage passed · review ${d.nextTarget}% exposure.`,action:'Review promotion',tab:'overview'});
        else if(d.canResume)alerts.push({...base,kind:'held',priority:6,tone:'amber',icon:'pause',title:'Rollout is held',reason:d.reason,action:'Review rollout',tab:'overview'});
      }
      alerts.sort((a,b)=>a.priority-b.priority||a.system.localeCompare(b.system)||a.id.localeCompare(b.id));
      const attentionRunIds=new Set(alerts.filter(a=>a.run).map(a=>a.run.id));
      const attentionSystems=new Set(alerts.map(a=>a.systemId));
      const active=current.filter(r=>!terminal.has(r.status));
      const clearances=alerts.filter(a=>a.kind==='clearance');
      const filter=['all','attention','active','clearance'].includes(ui.dashboardFilter)?ui.dashboardFilter:'all';
      const alertView=alerts.filter(a=>filter!=='clearance'||a.kind==='clearance');
      const displayRuns=(ui.dashboardShowHistory?runs:current).filter(r=>filter==='attention'?attentionRunIds.has(r.id):filter==='active'?!terminal.has(r.status):filter==='clearance'?clearances.some(a=>a.run?.id===r.id):true);
      const displayPlans=planList.filter(p=>filter==='attention'?attentionSystems.has(p.systemId):filter==='active'?active.some(r=>r.planId===p.id):filter==='clearance'?clearances.some(a=>a.systemId===p.systemId):true);
      const monitors=releaseList.filter(r=>!r.meta.readOnly).sort((a,b)=>({red:0,amber:1,blue:2,green:3}[a.decision.tone]??4)-({red:0,amber:1,blue:2,green:3}[b.decision.tone]??4));
      const events=flightPlans.journal(s).filter(e=>match(systemName(e.systemId),e.title,e.detail,e.runId,e.planId,e.legId)).slice(0,5);
      return {scope:s,filter,runs,current,plans:planList,builds:buildList,releases:releaseList,alerts,alertView,active,clearances,displayRuns,displayPlans,monitors,runtimeHealth,events,attentionRunIds,activeBuilds:buildList.filter(b=>['running','queued'].includes(b.status)),latestByPlan};
    }
    function summary(data) {
      return [
        {id:'attention',label:'Needs attention',value:data.alerts.length,icon:'bell',tone:data.alerts.some(a=>a.tone==='red')?'red':'amber',note:'Actionable conditions'},
        {id:'active',label:'Active flights',value:data.active.length,icon:'activity',tone:'blue',note:`${data.activeBuilds.length} build${data.activeBuilds.length===1?'':'s'} running`},
        {id:'clearance',label:'Awaiting clearance',value:data.clearances.length,icon:'shield',tone:'amber',note:'Evidence or review ready'},
        {id:'all',label:'Flight plans',value:data.plans.length,icon:'route',tone:'green',note:`${new Set(data.plans.map(p=>p.systemId)).size} systems in view`}
      ].map(x=>`<button class="dash-stat ${x.tone} ${data.filter===x.id?'selected':''}" data-action="dash-filter" data-id="${x.id}" aria-pressed="${data.filter===x.id}" title="${esc(x.note)}"><span class="dash-stat-label">${icon(x.icon,16)}${x.label}</span><span class="dash-stat-number">${fmt(x.value)}</span><span class="dash-stat-note">${esc(x.note)}</span></button>`).join('');
    }
    function alertAction(a) {
      const attrs=a.recordType==='build'?`data-id="${esc(a.build.id)}" data-tab="${esc(a.tab)}"`:a.recordType==='release'?`data-id="${esc(a.release.id)}" data-tab="${esc(a.tab)}"`:a.leg?legAttrs(a.run,a.leg,a.tab):`data-run-id="${esc(a.run.id)}"`;
      const cmd=a.recordType==='build'?'op-open-build':a.recordType==='release'?'op-open-release':a.leg?'op-open-leg':'op-open-flight';
      return action(a.action,cmd,attrs,'primary')+(a.kind==='ci'?external('verify',a.sourceContext,'Verify'):a.recordType==='release'||a.leg?.kind==='deploy'?external('dataflare',a.sourceContext,'Dataflare'):'');
    }
    function attention(data) {
      const count=data.alertView.length,visible=ui.dashboardAttentionExpanded?data.alertView:data.alertView.slice(0,4);
      return `<header class="dash-section-head"><div><h2>Needs attention <span class="dash-count ${count?'amber':''}">${count}</span></h2><p>Prioritized across your current scope</p></div>${count?`<span class="dash-priority-label">ACTION QUEUE</span>`:icon('circleCheck',19)}</header><div class="dash-alert-list ${ui.dashboardAttentionExpanded?'is-expanded':''}">${visible.map(a=>`<article class="dash-alert ${a.tone}"><div class="dash-alert-icon">${icon(a.icon,17)}</div><div class="dash-alert-body"><div class="dash-alert-context"><strong>${esc(a.system)}</strong><span>${esc(a.target)}</span></div><h3>${esc(a.title)}</h3><p title="${esc(a.reason)}">${esc(a.reason)}</p><div class="dash-alert-actions">${alertAction(a)}</div></div></article>`).join('')||`<div class="dash-empty-inline">${icon('circleCheck',22)}<div><strong>${query()?'No matching action items':data.filter==='clearance'?'No clearances waiting':'No action required'}</strong><p>${query()?'Try another system, branch, or flight.':data.filter==='clearance'?'No eligible transition currently needs a review.':'Current flights and monitors have no unresolved action items.'}</p></div></div>`}</div>${count>2?`<button class="dash-expand ${count<=4?'dash-expand-phone':''}" data-action="dash-expand-attention" aria-expanded="${!!ui.dashboardAttentionExpanded}">${ui.dashboardAttentionExpanded?'Show fewer':`Show all ${count} action items`}</button>`:''}`;
    }
    function runStatus(r) {
      if(r.legs.some(l=>l.status==='rolling_back'))return 'recovering';
      if(r.legs.some(l=>l.status==='reconciling'))return 'reconciling';
      if(r.legs.some(l=>l.status==='unknown'))return 'unknown';
      if(r.status==='failed'&&r.legs.some(l=>l.rollback?.status==='recovered')&&!r.legs.some(l=>l.status==='failed'&&l.rollback?.status!=='recovered'))return 'recovered';
      return r.status;
    }
    function routeStrip(r) {
      return `<div class="dash-leg-strip" aria-label="${esc(r.planName)} flight stages">${r.legs.map(l=>{const recovered=l.rollback?.status==='recovered'||l.status==='rolled_back',s=recovered?'recovered':l.status,live=['running','rolling_back','reconciling'].includes(s);return `<button class="dash-leg-segment ${tone(s)} ${live?'is-running':''}" data-action="op-open-leg" ${legAttrs(r,l)} title="${esc(l.name+' · '+name(s)+' · attempt '+l.attempt)}" aria-label="${esc(l.name+' · '+name(s)+' · attempt '+l.attempt)}"><span class="dash-leg-bar"></span><span class="dash-leg-label">${esc(({source:'Source',build:'Build',release:'Release',staging:'Staging','prod-eu':'EU','prod-na':'NA',publish:'Publish'})[l.id]||l.name)}</span></button>`;}).join('')}</div>`;
    }
    function runtimeFooter(r,data) {
      const item=data.runtimeHealth.filter(x=>x.run.id===r.id).sort((a,b)=>(b.leg.startedAt||0)-(a.leg.startedAt||0)||r.legs.indexOf(b.leg)-r.legs.indexOf(a.leg))[0];
      if(!item)return '';
      const {leg,health,issue}=item,metrics=health.metrics||[],errors=metrics.find(m=>m.id==='errors'),latency=metrics.find(m=>m.id==='latency');
      const label=issue==='fail'?'Failed':issue==='stale'?'Stale':issue==='low'?'Low traffic':health.status==='pass'?'Healthy':'Collecting';
      const color=issue==='fail'?'red':issue?'amber':health.status==='pass'?'green':'blue';
      const values=issue==='stale'?`Last observation ${duration(health.freshnessSeconds)} ago`:health.status==='inconclusive'?`${fmt(health.requests||0)} requests · collecting evidence`:[typeof errors?.value==='number'?`Errors ${fmt(errors.value,2)}%`:null,typeof latency?.value==='number'?`p99 ${fmt(latency.value)} ms`:null].filter(Boolean).join(' · ');
      return `<div class="dash-flight-health"><button class="dash-runtime-state ${color}" data-action="op-open-leg" ${legAttrs(r,leg,'health')} title="${esc(health.reason)}">${icon('activity',13)}<span>Runtime · ${esc(leg.name)}</span><strong>${label}</strong></button><span class="dash-runtime-values">${esc(values)}</span>${external('dataflare',{...contextFor(r,leg),artifactDigest:health.artifactDigest},'Dataflare')}</div>`;
    }
    function flights(data) {
      return `<header class="dash-section-head"><div><h2>${ui.dashboardShowHistory?'Flights':'Current flights'} <span class="dash-count">${data.displayRuns.length}</span></h2><p>${data.filter==='active'?'Flights with work still in progress':data.filter==='attention'?'Flights with an unresolved action':data.filter==='clearance'?'Flights waiting for a decision':'Live work and the latest flight for each plan'}</p></div><button class="dash-link" data-action="dash-toggle-history" aria-pressed="${!!ui.dashboardShowHistory}">${ui.dashboardShowHistory?'Current only':'Include history'}</button></header><div class="dash-flight-list">${data.displayRuns.slice(0,ui.dashboardShowHistory?20:8).map(r=>{const l=activeLeg(r),s=runStatus(r),isHistory=data.latestByPlan.get(r.planId)!==r.id&&terminal.has(r.status),completed=r.legs.filter(x=>x.status==='succeeded'||x.rollback?.status==='recovered').length;return `<article class="dash-flight ${tone(s)}"><div class="dash-flight-top"><div class="dash-flight-identity"><button class="dash-flight-name" data-action="op-open-flight" data-run-id="${esc(r.id)}">${esc(systemName(r.systemId))}<span class="mono">#${esc(r.id.split('-').at(-1))}</span></button><span class="dash-flight-description">${esc(r.planName)}${isHistory?' · Earlier flight':''}</span></div>${state(s)}</div>${routeStrip(r)}<div class="dash-flight-bottom"><span class="dash-current-leg">${icon(l?.kind==='build'?'cpu':l?.kind==='deploy'?'globe':'route',14)}<strong>${esc(l?.name||'Flight')}</strong><span>${esc(l?.kind==='deploy'?l.target:l?.kind==='build'?`${l.components.filter(c=>c.status==='succeeded').length}/${l.components.length} targets`:r.legs.filter(x=>x.status==='succeeded').length+'/'+r.legs.length+' legs')}</span></span><span class="dash-flight-meta"><code>${esc(short(r.sourceRevision))}</code><span>${duration(r.elapsed)}</span></span><div class="dash-flight-tools">${action(l?.kind==='build'?'Build logs':'Inspect','op-open-leg',legAttrs(r,l,l?.kind==='build'?'logs':'overview'))}${l?.kind==='deploy'?action('Health','op-open-leg',legAttrs(r,l,'health')):''}</div></div>${runtimeFooter(r,data)}<span class="sr-only">${completed} of ${r.legs.length} legs observed complete.</span></article>`;}).join('')||`<div class="dash-empty-inline">${icon('route',24)}<div><strong>No flights in this view</strong><p>${data.plans.length?'Choose another filter or start a flight from a plan.':'Create a flight plan for a system to get started.'}</p></div></div>`}</div>${data.displayRuns.length>(ui.dashboardShowHistory?20:8)?`<p class="dash-list-note">Showing ${ui.dashboardShowHistory?20:8} of ${data.displayRuns.length}. Use search or project scope to narrow this view.</p>`:''}`;
    }
    function plans(data) {
      return `<header class="dash-section-head"><div><h2>Flight plans <span class="dash-count">${data.displayPlans.length}</span></h2><p>Published routes and their latest executions</p></div><button class="dash-link" data-action="nav" data-id="flights">All plans</button></header><div class="dash-plan-list">${data.displayPlans.map(p=>{const r=data.current.find(x=>x.id===data.latestByPlan.get(p.id)),issue=data.alerts.find(a=>a.run?.planId===p.id),s=r?runStatus(r):'waiting';return `<article class="dash-plan-row"><span class="dash-plan-icon">${icon('route',18)}</span><div class="dash-plan-main"><button class="dash-plan-name" data-action="op-open-plan" data-id="${esc(p.id)}">${esc(p.name)}</button><p>${esc(p.owner)}<span>v${p.revision}</span><span>${p.legs.length} legs</span>${p.draft?'<span class="dash-draft">Draft changes</span>':''}</p></div><div class="dash-plan-latest">${r?state(s):'<span class="dash-muted">No flights yet</span>'}<small>${issue?esc(issue.title):r?esc('Flight #'+r.id.split('-').at(-1)):esc('Ready to configure')}</small></div><button class="dash-plan-open" data-action="op-open-plan" data-id="${esc(p.id)}" aria-label="${esc('Open '+p.name)}">${icon('chevronRight',17)}</button></article>`;}).join('')||`<div class="dash-empty-inline">${icon('route',22)}<div><strong>No matching flight plans</strong><p>Adjust the filters or create a plan for a catalog system.</p></div></div>`}</div>`;
    }
    function monitors(data) {
      const values=ui.dashboardMonitorsExpanded?data.monitors:data.monitors.slice(0,4);
      return `<header class="dash-section-head"><div><h2>Deployment health <span class="dash-count">${data.monitors.length}</span></h2><p>Current routing and required rollout signals</p></div><button class="dash-link" data-action="nav" data-id="deployments">All deployments</button></header><div class="dash-monitor-labels" aria-hidden="true"><span>Deployment</span><span>Errors</span><span>p95</span><span>Green</span></div><div class="dash-monitor-list">${values.map(r=>{const errors=r.checks.find(m=>m.id==='errors'),latency=r.checks.find(m=>m.id==='latency'),stale=r.sourceMode==='stale';return `<article class="dash-monitor-row"><button class="dash-monitor-identity" data-action="op-open-release" data-id="${esc(r.id)}" data-tab="diagnostics"><strong>${esc(r.meta.system)}<small>${esc(r.meta.environment)}</small></strong>${state(r.decision.phase==='recovering'?'recovering':r.decision.verdict==='fail'?'failed':r.decision.verdict==='inconclusive'?'inconclusive':r.decision.phase,r.sourceMode==='stale'?'Metrics stale':r.sourceMode==='low'?'Low traffic':r.decision.canAdvance?'Ready to advance':undefined)}</button><span class="dash-monitor-value ${stale?'amber':tone(errors?.status)}"><small>Errors</small>${stale?'—':errors?`${fmt(errors.value,2)}%`:'—'}</span><span class="dash-monitor-value ${stale?'amber':tone(latency?.status)}"><small>p95</small>${stale?'—':latency?`${fmt(latency.value)}<em>ms</em>`:'—'}</span><div class="dash-monitor-exposure"><span>${fmt(r.snapshot.rollout.observed,0)}<em>%</em></span><i><b style="width:${Math.max(0,Math.min(100,r.snapshot.rollout.observed))}%"></b></i></div></article>`;}).join('')||`<div class="dash-empty-inline">${icon('activity',22)}<div><strong>No deployment monitors in this scope</strong><p>A deployed target will expose its routing and health here.</p></div></div>`}</div>${data.monitors.length>4?`<button class="dash-expand" data-action="dash-expand-monitors" aria-expanded="${!!ui.dashboardMonitorsExpanded}">${ui.dashboardMonitorsExpanded?'Show fewer':`Show all ${data.monitors.length} monitors`}</button>`:''}<footer class="dash-monitor-footer"><span>${icon('info',14)}Synthetic observations</span><div>${external('dataflare',{},'Open Dataflare')}${action('Connections','op-configure-integrations')}</div></footer>`;
    }
    function activity(data) {
      return `<header class="dash-section-head"><div><h2>Recent activity</h2><p>From the flight execution journal</p></div>${icon('activity',18)}</header><div class="dash-activity-list">${data.events.map(e=>`<button class="dash-activity-row" data-action="op-open-flight" data-run-id="${esc(e.runId)}"><span class="dash-event-mark ${e.tone}">${icon(e.type.includes('failed')?'warning':e.type.includes('clearance')?'shield':e.type.includes('succeeded')||e.type.includes('observed')?'check':'activity',13)}</span><span><strong>${esc(e.title)}</strong><small>${esc(systemName(e.systemId))}${e.legId?' · '+esc(e.legId):''}</small></span><time>${esc(age(Math.max(0,flightPlans.time-e.at)))}</time></button>`).join('')||'<p class="dash-list-note">Flight activity will appear here.</p>'}</div>`;
    }
    function view() {
      const data=snapshot();
      return `<div class="operations-dashboard"><header class="dash-heading"><div><h1>Overview</h1><p>Flights, clearances, and the health of your systems.</p></div><div class="dash-heading-actions"><label class="dash-search">${icon('search',17)}<input id="dashboard-search" type="search" autocomplete="off" value="${esc(ui.dashboardSearch||'')}" aria-label="Search flights, plans, systems, and builds" placeholder="Search systems, flights…"></label><button class="button primary dash-create" data-action="op-new-plan">${icon('plus',16)}<span>New flight plan</span></button></div></header><div class="dash-summary" id="dash-summary">${summary(data)}</div><div class="dash-layout"><section class="dash-panel dash-attention-panel" id="dash-attention" aria-label="Items needing attention">${attention(data)}</section><section class="dash-panel dash-flights-panel" id="dash-flights" aria-label="Flights">${flights(data)}</section><section class="dash-panel dash-plans-panel" id="dash-plans" aria-label="Flight plans">${plans(data)}</section><section class="dash-panel dash-monitors-panel" id="dash-monitors" aria-label="Deployment health monitors">${monitors(data)}</section><section class="dash-panel dash-activity-panel" id="dash-activity" aria-label="Recent flight activity">${activity(data)}</section></div><footer class="dash-footer"><span>${icon('lock',13)}Private workspace</span><span>Interactive demo · browser-local execution and telemetry</span></footer></div>`;
    }
    function refresh() {
      if(ui.view!=='dashboard')return;
      const data=snapshot();
      [['dash-summary',summary],['dash-attention',attention],['dash-flights',flights],['dash-plans',plans],['dash-monitors',monitors],['dash-activity',activity]].forEach(([id,fn])=>setHTML(id,fn(data)));
    }
    function act(actionName,el) {
      if(actionName==='dash-filter')ui.dashboardFilter=el.dataset.id;
      else if(actionName==='dash-expand-attention')ui.dashboardAttentionExpanded=!ui.dashboardAttentionExpanded;
      else if(actionName==='dash-toggle-history')ui.dashboardShowHistory=!ui.dashboardShowHistory;
      else if(actionName==='dash-expand-monitors')ui.dashboardMonitorsExpanded=!ui.dashboardMonitorsExpanded;
      else return false;
      refresh();return true;
    }
    function input(event) {if(event.target.id!=='dashboard-search')return false;ui.dashboardSearch=event.target.value;refresh();return true;}
    return {view,refresh,act,input,change:()=>false,snapshot};
  };
})(typeof window==='undefined'?globalThis:window);
