const assert=require('node:assert/strict');
const Catalog=require('../dist/workspace-catalog.js');
const Builds=require('../dist/build-store.js');
const Flights=require('../dist/flight-plan-store.js');
const Releases=require('../dist/release-store.js');
require('../dist/operations-dashboard.js');
const catalog=new Catalog(),builds=new Builds({catalog}),flightPlans=new Flights({catalog}),store=new Releases({catalog,builds});
const ui={view:'dashboard',projectId:'all',systemId:'all'};
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const dashboard=global.FlightdeckDashboard({ui,catalog,builds,flightPlans,store,esc,icon:n=>`<svg data-icon="${n}"></svg>`,fmt:n=>String(n),setHTML:()=>{},integrations:{verify:()=>({url:'https://verify.example.test/'}),dataflare:()=>({url:'https://observe.example.test/'})}});
let checks=0;
function check(label,fn){fn();checks++;process.stdout.write(`ok ${checks} - ${label}\n`);}
check('Current flights exclude the superseded build failure, while history preserves it',()=>{
  const data=dashboard.snapshot();
  assert.equal(data.current.length,3);
  assert(data.runs.some(r=>r.id==='flight-gmacko-41'));
  assert(!data.current.some(r=>r.id==='flight-gmacko-41'));
  assert(!data.alerts.some(a=>a.run?.id==='flight-gmacko-41'));
});
check('Unrelated CI failures remain exact build records with their own revision and Verify identity',()=>{
  const data=dashboard.snapshot(),failed=data.alerts.find(a=>a.id==='build:build-4108');
  assert.equal(failed.build.verification.status,'failed');
  assert.equal(failed.sourceContext.verificationId,'verify-build-4108-1');
  assert.equal(failed.sourceContext.sourceRevision,builds.get('build-4108').revision);
  assert.equal(data.alerts.find(a=>a.id==='build:build-4107').sourceContext.verificationId,undefined);
});
check('Project and system scope apply to flights, builds, plans, monitors, and action items',()=>{
  ui.projectId='customer';ui.systemId='gmacko';
  const data=dashboard.snapshot();
  assert.equal(data.plans.length,1);assert.equal(data.current.length,1);
  for(const value of [...data.runs,...data.builds,...data.alerts])assert.equal(value.systemId,'gmacko');
  assert.equal(data.releases.length,0);
  ui.projectId='all';ui.systemId='all';
});
check('Evidence search finds the failed assertion rather than fabricating a matching flight',()=>{
  ui.dashboardSearch='idempotency';const data=dashboard.snapshot();
  assert.equal(data.alerts.length,1);assert.equal(data.alerts[0].id,'build:build-4108');
  assert.equal(data.current.length,0);assert.equal(data.plans.length,0);
  ui.dashboardSearch='';
});
check('Clearance filter includes only eligible review items',()=>{
  ui.dashboardFilter='clearance';const data=dashboard.snapshot();
  assert.equal(data.alertView.length,1);assert.equal(data.alertView[0].kind,'clearance');
  assert.equal(data.displayRuns[0].id,'flight-hiring-18');
  ui.dashboardFilter='all';
});
check('A retry removes the old build attempt from the action queue without deleting it',()=>{
  const result=builds.retry('build-4107');assert(result.ok);
  assert(!dashboard.snapshot().alerts.some(a=>a.id==='build:build-4107'));
  assert.equal(builds.get('build-4107').status,'failed');
});
check('Observed regional recovery clears the action while retaining the failed component receipt',()=>{
  assert(flightPlans.command('flight-gmacko-42','rollback-leg',{legId:'prod-na'}).ok);
  flightPlans.tick(20);
  const run=flightPlans.run('flight-gmacko-42'),leg=run.legs.find(l=>l.id==='prod-na');
  assert.equal(leg.rollback.status,'recovered');
  assert(!dashboard.snapshot().alerts.some(a=>a.id==='flight:flight-gmacko-42:prod-na'));
  assert(leg.history.some(h=>h.status==='failed'));
  assert.equal(run.legs.find(l=>l.id==='prod-eu').status,'succeeded');
});
check('The home renders drill-down actions, actual external links, and the synthetic source label',()=>{
  const html=dashboard.view();
  for(const value of ['data-action="op-open-leg"','data-action="op-open-build"','data-action="op-open-release"','data-action="op-open-plan"','https://verify.example.test/','https://observe.example.test/','Synthetic observations'])assert(html.includes(value));
});
const runtimePlans=new Flights({catalog});
let healthProbe=()=>null;
const runtimeDashboard=global.FlightdeckDashboard({ui,catalog,builds,flightPlans:runtimePlans,store,esc,icon:n=>`<svg data-icon="${n}"></svg>`,fmt:n=>String(n),setHTML:()=>{},healthMonitor:{snapshot:(r,l)=>healthProbe(r,l)},integrations:{verify:()=>({url:'https://verify.example.test/'}),dataflare:()=>({url:'https://observe.example.test/'})}});
const observed=(r,l,overrides={})=>({isCurrent:true,status:'fail',scenario:'regression',observedAt:r.clock,freshnessSeconds:0,artifactDigest:r.artifact?.digest,requests:480,reason:'Qualified runtime p99 exceeds the observation policy.',metrics:[{id:'errors',value:.62,unit:'%',verdict:'fail',samples:480,requiredSamples:200,windowSeconds:20,requiredWindowSeconds:15},{id:'latency',value:650,unit:'ms',verdict:'fail',samples:480,requiredSamples:200,windowSeconds:20,requiredWindowSeconds:15}],...overrides});
check('Qualified current runtime failures are actionable, deduplicated, and separate from clearance',()=>{
  healthProbe=(r,l)=>r.id==='flight-gmacko-42'&&['prod-eu','prod-na'].includes(l.id)?observed(r,l):null;
  const before=JSON.stringify(runtimePlans.run('flight-gmacko-42').legs.map(l=>l.clearance));
  const data=runtimeDashboard.snapshot(),alert=data.alerts.find(a=>a.id==='health:flight-gmacko-42:prod-eu');
  assert(alert);assert.equal(alert.tab,'health');assert.equal(alert.sourceContext.artifactDigest,runtimePlans.run('flight-gmacko-42').artifact.digest);
  assert.equal(data.alerts.filter(a=>a.run?.id==='flight-gmacko-42'&&a.leg?.id==='prod-na').length,1);
  assert(runtimeDashboard.view().includes('p99 650 ms'));
  assert.equal(JSON.stringify(runtimePlans.run('flight-gmacko-42').legs.map(l=>l.clearance)),before);
});
check('Unavailable, warming, and superseded runtime observations do not create action noise',()=>{
  for(const override of [{status:'unavailable',observedAt:null},{status:'inconclusive',scenario:'low',requests:5,metrics:[{id:'latency',verdict:'inconclusive',samples:5,requiredSamples:200,windowSeconds:5,requiredWindowSeconds:15}]},{isCurrent:false}]){
    healthProbe=(r,l)=>r.id==='flight-gmacko-42'&&l.id==='prod-eu'?observed(r,l,override):null;
    const data=runtimeDashboard.snapshot();assert(!data.alerts.some(a=>a.id.startsWith('health:')));
    if(override.status==='unavailable'||override.isCurrent===false)assert.equal(data.runtimeHealth.length,0);
  }
});
check('Stale and qualified low-traffic runtime windows link to health without changing p95 monitors',()=>{
  const original=runtimeDashboard.snapshot().monitors.map(r=>({id:r.id,checks:r.checks}));
  healthProbe=(r,l)=>r.id==='flight-gmacko-42'&&l.id==='prod-eu'?observed(r,l,{status:'stale',scenario:'stale',freshnessSeconds:17}):null;
  let alert=runtimeDashboard.snapshot().alerts.find(a=>a.id==='health:flight-gmacko-42:prod-eu');
  assert.equal(alert.title,'Runtime metrics are stale');assert.equal(alert.tab,'health');assert(runtimeDashboard.view().includes('Last observation 17s ago'));
  healthProbe=(r,l)=>r.id==='flight-gmacko-42'&&l.id==='prod-eu'?observed(r,l,{status:'inconclusive',scenario:'low',requests:20,metrics:[{id:'latency',verdict:'inconclusive',samples:20,requiredSamples:200,windowSeconds:20,requiredWindowSeconds:15}]}):null;
  alert=runtimeDashboard.snapshot().alerts.find(a=>a.id==='health:flight-gmacko-42:prod-eu');assert.equal(alert.title,'Runtime coverage is low');
  assert.deepEqual(runtimeDashboard.snapshot().monitors.map(r=>({id:r.id,checks:r.checks})),original);
});
process.stdout.write(`${checks} dashboard semantic checks passed.\n`);
