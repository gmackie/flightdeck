(function(root){
  'use strict';
  root.RunwayOperations = root.FlightdeckOperations =function(ctx){
    const {ui,catalog,flightPlans,builds,store,integrations,esc,icon,button,render,route,toast,openModal,closeModal}=ctx;
    const inScope=x=>(ui.projectId==='all'||x.projectId===ui.projectId)&&(ui.systemId==='all'||x.systemId===ui.systemId);
    function focusScope(x){if(!inScope(x)){ui.projectId=x.projectId;ui.systemId=x.systemId;}}
    function finish(){closeModal();route();render();}
    function act(action,el){
      const d=el.dataset||{};
      if(action==='nav'&&d.id==='more'){openModal('op-navigation');return true;}
      if(!action.startsWith('op-'))return false;
      if(action==='op-open-flight'||action==='op-open-leg'){
        const run=flightPlans.run(d.runId||d.id);if(!run){toast('This flight is no longer available in this browser.');return true;}
        const leg=d.legId?run.legs.find(x=>x.id===d.legId):null;
        if(d.legId&&!leg){toast('This leg is not part of the selected flight.');return true;}
        focusScope(run);ui.flightPlanId=run.planId;ui.flightRunId=run.id;ui.flightEditor=null;ui.flightTab='route';
        if(action==='op-open-leg'){
          if(!leg){toast('Choose a leg to inspect its execution.');return true;}
          const changed=ui.diagnosticRunId!==run.id||ui.diagnosticLegId!==leg.id;
          ui.view='flight-detail';ui.diagnosticRunId=run.id;ui.diagnosticLegId=leg.id;ui.diagnosticTab=['overview','logs','health','evidence'].includes(d.tab)?d.tab:'overview';
          if(changed){ui.diagnosticSearch='';ui.diagnosticSeverity='all';ui.diagnosticComponent='all';ui.diagnosticAttempt=null;}
        }else{
          ui.view='flights';ui.flightSelectedLeg=leg?.id||null;ui.flightInspect=d.inspect==='clearance'?'clearance':'leg';ui.flightMobileDetail=!!leg;
        }
        finish();return true;
      }
      if(action==='op-open-plan'){
        const plan=flightPlans.plan(d.id);if(!plan){toast('This flight plan is unavailable.');return true;}
        focusScope(plan);ui.view='flights';ui.flightPlanId=plan.id;ui.flightRunId=flightPlans.runs({planId:plan.id})[0]?.id||null;ui.flightTab=d.tab==='definition'?'definition':'route';ui.flightEditor=null;ui.flightSelectedLeg=null;ui.flightMobileDetail=false;finish();return true;
      }
      if(action==='op-open-build'){
        const build=builds.get(d.id);if(!build){toast('This build is unavailable.');return true;}
        focusScope(build);ui.view='builds';ui.buildSection='runs';ui.buildId=build.id;ui.buildTab=['overview','logs','artifacts','evidence'].includes(d.tab)?d.tab:'overview';ui.mobileOpen=true;ui.buildFilter='all';ui.buildSearch='';finish();return true;
      }
      if(action==='op-open-release'){
        const release=store.catalog().find(x=>x.id===d.id);if(!release){toast('This deployment is unavailable.');return true;}
        focusScope(release.meta);ui.view='deployments';ui.selected=release.id;ui.tab=['overview','diagnostics','logs','activity','release'].includes(d.tab)?d.tab:'overview';ui.mobileOpen=true;ui.cursor=null;finish();return true;
      }
      if(action==='op-new-plan'){openModal('fp-create-review');return true;}
      if(action==='op-configure-integrations'||action==='op-integrations'){openModal('op-integrations',{systemId:d.systemId||ui.systemId});return true;}
      if(action==='op-save-integrations'){
        const value=id=>document.getElementById(id)?.value.trim()||'';
        const result=integrations.configure({dataflareBase:value('op-dataflare-base'),systemId:value('op-dataflare-system'),projectId:value('op-dataflare-project'),dashboardId:value('op-dataflare-dashboard'),remove:!value('op-dataflare-project')});
        if(!result.ok){toast(result.reason||'Check the connection settings.');return true;}
        closeModal();render();toast('Dashboard links saved for this browser. Live telemetry remains disconnected.');return true;
      }
      if(action==='op-reset-integrations'){integrations.reset();closeModal();render();toast('Default dashboard links restored.');return true;}
      return false;
    }
    function modal(){
      if(ui.modal==='op-navigation')return {title:'Workspace',body:`<div class="op-more-grid">${[['environments','Preview systems','branch'],['control','Control plane','layers'],['builds','Builds','cpu'],['artifacts','Artifacts','box'],['delivery','Delivery','release'],['previews','Preview manager','verify'],['inbox','Inbox','bell'],['systems','Systems & projects','globe']].map(([id,name,glyph])=>button(name,'nav','quiet',`data-id="${id}"`,glyph)).join('')}${button('Connections','op-configure-integrations','quiet','','plug')}${button('MCP explorer','show-mcp','quiet','','code')}<a class="button quiet" href="/remote-builds.html">${icon('cpu',16)}Remote builds</a></div>`,actions:button('Close','close-modal','quiet')};
      if(ui.modal!=='op-integrations')return null;
      const settings=integrations.settings(),requested=ui.modalData?.systemId,systems=catalog.systems(),systemId=systems.some(x=>x.id===requested)?requested:systems[0]?.id||'',mapping=settings.dataflareMappings?.[systemId]||{};
      return {title:'Diagnostics connections',wide:true,body:`<p>Open Verify with the exact CI context and Dataflare with a saved project or dashboard mapping.</p><section class="op-connection"><header>${icon('verify',20)}<div><h3>Verify</h3><p>CI context handoff · evidence must be resolved separately</p></div></header><a class="button quiet" href="${esc(integrations.verify({}).url)}" target="_blank" rel="noopener noreferrer">Open Verify ${icon('external',14)}</a></section><section class="op-connection"><header>${icon('chart',20)}<div><h3>Dataflare</h3><p>Dashboard links configured · live telemetry not connected</p></div></header><div class="op-connection-form"><label class="op-field op-wide">Dashboard application URL<input id="op-dataflare-base" type="url" value="${esc(settings.dataflareBase)}" autocomplete="off" spellcheck="false"></label><label class="op-field">Runway system<select id="op-dataflare-system">${systems.map(s=>`<option value="${esc(s.id)}" ${s.id===systemId?'selected':''}>${esc(s.name)}</option>`).join('')}</select></label><label class="op-field">Dataflare project ID<input id="op-dataflare-project" value="${esc(mapping.projectId||'')}" placeholder="Optional · uses fleet if empty" maxlength="128" autocomplete="off"></label><label class="op-field op-wide">Saved dashboard ID<input id="op-dataflare-dashboard" value="${esc(mapping.dashboardId||'')}" placeholder="Optional · opens project dashboards" maxlength="128" autocomplete="off"></label></div></section><p class="op-connection-note">These settings store links, not credentials. Charts in this prototype use simulated observations. Adding a dashboard link does not connect a collector or authorize a rollout.</p>`,actions:button('Restore defaults','op-reset-integrations','quiet')+button('Save links','op-save-integrations','primary')};
    }
    function change(event){
      if(event.target.id!=='op-dataflare-system')return;
      const mapping=integrations.settings().dataflareMappings?.[event.target.value]||{};
      const project=document.getElementById('op-dataflare-project'),dashboard=document.getElementById('op-dataflare-dashboard');
      if(project)project.value=mapping.projectId||'';if(dashboard)dashboard.value=mapping.dashboardId||'';
    }
    return {act,modal,change};
  };
})(typeof globalThis!=='undefined'?globalThis:this);
