'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const elements=new Map(),listeners=new Map(),data=new Map();
function element(id){if(!elements.has(id))elements.set(id,{id,innerHTML:'',textContent:'',dataset:{},inert:false,isConnected:true,contains:()=>false,classList:{add(){},remove(){},toggle(){}},querySelector:()=>null,querySelectorAll:()=>[],focus(){},style:{}});return elements.get(id);}
const location={hash:'',search:'',origin:'https://flightdeck.test'},history={pushState(_,__,url){location.hash=url;},replaceState(_,__,url){location.hash=url;}};
const document={hidden:false,activeElement:null,body:element('body'),documentElement:element('html'),getElementById:element,querySelector:()=>null,querySelectorAll:()=>[],addEventListener(){},createElement:()=>element('created')};
const sandbox={console,TextEncoder,TextDecoder,URL,URLSearchParams,structuredClone,location,history,document,navigator:{},matchMedia:()=>({matches:false,addEventListener(){}}),setInterval:()=>1,setTimeout:()=>1,clearTimeout(){},requestAnimationFrame:fn=>fn(),addEventListener:(name,fn)=>listeners.set(name,fn),localStorage:{getItem:k=>data.get(k)||null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)}};
sandbox.window=sandbox;vm.createContext(sandbox);
const dist=path.resolve(__dirname,'../dist'),html=fs.readFileSync(path.join(dist,'index.html'),'utf8');
for(const match of html.matchAll(/<script (?:defer )?src="([^"]+)"/g))vm.runInContext(fs.readFileSync(path.join(dist,match[1]),'utf8'),sandbox,{filename:match[1]});
const app=sandbox.FlightdeckApp;
let passed=0,failed=0;
function check(name,fn){try{fn();passed++;console.log('PASS '+name);}catch(error){failed++;console.error('FAIL '+name+'\n'+String(error.message).split('\n')[0]);}}
function navigate(hash){location.hash=hash;listeners.get('hashchange')();return elements.get('release-app').innerHTML;}
function act(type,id,extra={}){return app.control.command(type,{id,...extra});}
check('Every catalog system renders home and all operations tabs with real stores',()=>{
  for(const system of [{id:'all'},...app.catalog.systems()]){
    const suffix=system.id==='all'?'':'?system='+encodeURIComponent(system.id);
    const home=navigate('#/dashboard'+suffix);assert.match(home,/ck-dashboard/);assert(!/\bundefined\b|\bNaN\b/.test(home));
    for(const tab of ['resources','plans','recovery','providers','runtime','mcp']){
      const page=navigate('#/control/'+tab+suffix);assert.match(page,/ctl-workspace/);assert(!/\bundefined\b|\bNaN\b/.test(page),system.id+' '+tab);
    }
  }
});
check('Home action queue and preview rows respect selected system scope',()=>{
  for(const system of app.catalog.systems()){
    navigate('#/dashboard?system='+system.id);const s=app.cockpitUI.snapshot();
    assert(s.ops.resources.every(r=>r.systemId===system.id));assert(s.environments.every(r=>r.systemId===system.id));
    for(const alert of s.alerts){if(alert.record){const record=app.control.get(alert.tab==='recovery'?'recoveries':'plans',alert.record);assert.equal(record.systemId,system.id);}else assert.equal(alert.systemId,system.id);}
  }
});
check('A restored held flight targets the next eligible leg instead of queued Publish',()=>{
  navigate('#/dashboard?system=hiring-platform');
  const checkpoint=JSON.parse(data.get('flightdeck-flight-plans-v1'));
  const run=checkpoint.runs.find(r=>r.id==='flight-hiring-18');
  run.status='running';run.legs.find(l=>l.id==='prod-eu').status='waiting';
  const restored=new sandbox.FlightPlanStore({catalog:app.catalog,storage:{getItem:()=>JSON.stringify(checkpoint),setItem(){}}});
  const held=restored.run(run.id);assert.equal(held.status,'held');
  const original=app.dashboardUI.snapshot,projection=original();
  app.dashboardUI.snapshot=()=>({...projection,displayRuns:[held]});
  try{
    const footer=app.cockpitUI.view().match(/<div class="ck-flight-foot">([\s\S]*?)<\/article>/)?.[1];
    assert(footer,'The restored flight has a current-stage footer.');
    assert.match(footer,/data-leg-id="prod-eu"/);assert.doesNotMatch(footer,/data-leg-id="publish"/);
  }finally{app.dashboardUI.snapshot=original;}
});
check('An awaiting resource clearance is represented in the action queue',()=>{
  navigate('#/dashboard?system=hiring-platform');const s=app.cockpitUI.snapshot();
  assert(s.alerts.some(a=>a.record==='cp-hiring-staging'),'The clearance counter must have a corresponding review action.');
});
check('A recovery that is running no longer asks for clearance',()=>{
  act('recovery.plan','rc-hiring-na');act('recovery.authorize','rc-hiring-na');act('recovery.execute','rc-hiring-na');
  navigate('#/dashboard?system=hiring-platform');const a=app.cockpitUI.snapshot().alerts.find(a=>a.record==='rc-hiring-na');
  assert(!a||!/clearance required/i.test(a.title));
  for(let i=0;i<16;i++)app.control.tick(1);
  assert(!app.cockpitUI.snapshot().alerts.some(a=>a.record==='rc-hiring-na'));
});
check('Out-of-scope resource plan IDs cannot render another system details',()=>{
  const out=navigate('#/control/plans?id=cp-hiring-staging&system=checkout');
  assert.equal(app.ui.systemId,'checkout');assert(!out.includes('Hiring staging · resource change'));assert(!out.includes('sim:release-hiring-platform'));
});
check('MCP result context resets when scope changes',()=>{
  navigate('#/control/mcp?system=hiring-platform');app.controlUI.act('ctl-tool',{dataset:{id:'resources_list'}});app.controlUI.act('ctl-tool-run',{dataset:{}});
  assert(app.ui.controlToolResult.records.length>0);assert.equal(app.ui.controlToolResult.scope.systemId,'hiring-platform');
  navigate('#/control/mcp?system=checkout');assert(!app.ui.controlToolResult,'A previous scope result must not remain under new scoped arguments.');
});
check('Unknown-operation readout counts operations instead of unknown inventory observations',()=>{
  app.control.reset();const out=navigate('#/control/runtime');
  assert(/<span>Uncertain outcomes<\/span><strong[^>]*>0<\/strong>/.test(out),'No provider operation is unknown in the initial scenario.');
  act('plan.scenario','cp-hiring-staging',{mode:'lost_response'});act('plan.approve','cp-hiring-staging');act('plan.apply','cp-hiring-staging');
  for(let i=0;i<12;i++)app.control.tick(1);
  const updated=navigate('#/control/runtime');assert(/<span>Uncertain outcomes<\/span><strong[^>]*>1<\/strong>/.test(updated),'One lost-response operation should be counted.');
});
check('Awaiting-clearance summary includes separately prepared recovery decisions',()=>{
  app.control.reset();act('recovery.plan','rc-hiring-na');const out=navigate('#/dashboard?system=hiring-platform');
  const snapshot=app.cockpitUI.snapshot(),expected=snapshot.data.clearances.length+snapshot.ops.summary.plansAwaiting+snapshot.ops.recoveries.filter(r=>r.status==='awaiting_clearance').length;
  const match=out.match(/<strong>(\d+)<\/strong><span>Awaiting clearance<\/span>/);assert(match);assert.equal(Number(match[1]),expected);
});
check('Initial queue depth has no unbacked pending apply jobs',()=>{app.control.reset();assert.equal(app.control.snapshot().summary.queueDepth,0);});
check('Three decisions retain an expand control for the two-row mobile action queue',()=>{
  app.control.reset();app.ui.cockpitAllAlerts=false;const out=navigate('#/dashboard?system=hiring-platform');
  assert.equal(app.cockpitUI.snapshot().alerts.length,3);assert(out.includes('data-action="ck-alerts"'),'Mobile hides the third row until the expand control is used.');
  app.cockpitUI.act('ck-alerts',{dataset:{}});assert.equal(app.ui.cockpitAllAlerts,true);
});
check('Provider qualification and external links never assert live execution',()=>{
  app.control.command('provider.preflight',{id:'cf-native'});for(let i=0;i<4;i++)app.control.tick(1);
  const out=navigate('#/control/providers?id=cf-native');assert.match(out,/not production-qualified|no production qualification/);assert.match(out,/simulated/i);
  assert.equal(app.integrations.dataflare({systemId:'hiring-platform'}).connected,false);
});
check('Preview observatory deep links preserve identity and selected tab',()=>{
  for(const tab of ['system','data','tests','lifecycle']){
    const out=navigate('#/environments/checkout-pr-148/'+tab+'?system=checkout');
    assert.equal(app.ui.observatoryId,'checkout-pr-148');assert.equal(app.ui.observatoryTab,tab);assert.equal(app.ui.systemId,'checkout');assert.match(out,/Checkout|checkout/);assert(!/\bundefined\b|\bNaN\b/.test(out));
  }
});
console.log(`${passed} cockpit integration checks passed; ${failed} failed.`);if(failed)process.exitCode=1;
