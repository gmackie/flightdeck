export const referenceContext = Object.freeze({system:'hiring-platform',environment:'preview-mr42',release:'hire-r42',evidence:'hire-ev42'});
export const metricPolicies = Object.freeze([
  {id:'booking',name:'Booking confirmation',unit:'s',threshold:2.5,minSamples:200,maxAge:60,baseline:1.5,explanation:'p95 from eligible completed booking operations. Pending outcomes have a separate guardrail.'},
  {id:'calendar',name:'Oldest calendar outcome',unit:'s',threshold:90,minSamples:20,maxAge:60,baseline:12,explanation:'Age of the oldest unresolved calendar mutation. Unknown outcomes keep pending reservations blocked.'},
  {id:'outbox',name:'Outbox delivery lag',unit:'s',threshold:15,minSamples:100,maxAge:60,baseline:3,explanation:'p95 between aggregate commit and acknowledged consumer receipt. Duplicate deliveries are deduplicated.'},
  {id:'overlap',name:'Confirmed booking conflicts',unit:'',threshold:0,minSamples:100,maxAge:60,baseline:0,explanation:'Observed invariant breaches among confirmed bookings. Any breach fails; a zero count alone is not proof of universal correctness.'},
  {id:'errors',name:'Request error rate',unit:'%',threshold:1,minSamples:200,maxAge:60,baseline:0.2,explanation:'Errors divided by eligible requests in the same release cohort. Provider and application failure causes remain distinguishable.'}
]);

export function readContext(search='') {
  const input = new URLSearchParams(search), context={...referenceContext};
  for(const key of Object.keys(context)) if(input.has(key)) context[key]=input.get(key);
  return {context,supported:Object.entries(context).every(([key,value])=>value===referenceContext[key])};
}
export function contextQuery(context=referenceContext) {return new URLSearchParams(context).toString();}
export function metricVerdict(metric, policy) {
  if(!metric || !Number.isFinite(metric.value) || metric.age>policy.maxAge || metric.samples<policy.minSamples || metric.complete!==true) return 'inconclusive';
  return metric.value>policy.threshold?'fail':'pass';
}
export function createState() {
  return {tick:0,sequence:3,scenario:'healthy',paused:false,phase:'held',traffic:10,target:10,selected:'scheduling',evidence:'required',owner:'required',tab:'overview',metrics:metricPolicies.map((p,i)=>({id:p.id,value:[1.7,18,4,0,0.3][i],age:3,samples:[240,32,420,240,550][i],complete:true,history:Array.from({length:24},(_,j)=>[1.7,18,4,0,0.3][i]*(1+Math.sin(j*.8+i)*.12))})),events:[{seq:3,title:'Canary held at 10%',detail:'Awaiting current ownership and verification receipts.',kind:'hold'},{seq:2,title:'Isolated system materialized',detail:'8 Worker bundles · dedicated state, queues and connector sandbox.',kind:'pass'},{seq:1,title:'Dataset generation pinned',detail:'hiring-safe-v17 · synthetic identities · policy safe/v3.',kind:'pass'}]};
}
export function verdict(state) {
  const metrics=metricPolicies.map(p=>metricVerdict(state.metrics.find(m=>m.id===p.id),p));
  if(metrics.includes('fail')||state.evidence==='fail') return 'fail';
  if(metrics.includes('inconclusive')||state.owner!=='accepted'||state.evidence!=='pass') return 'inconclusive';
  return 'pass';
}
function event(state,title,detail,kind='activity') {state.events.unshift({seq:++state.sequence,title,detail,kind});state.events=state.events.slice(0,40);}
export function act(previous, action, value) {
  const s=structuredClone(previous);
  if(action==='pause')s.paused=!s.paused;
  if(action==='select')s.selected=value;
  if(action==='receipt') {s.owner='accepted';s.evidence='pass';event(s,'Demo receipts accepted','Local fixtures match hire-r42, manifest demo-sha256:hire-8d2a71b:preview-mr42 and dataset generation 17. No cross-site synchronization.','pass');}
  if(action==='scenario') {
    const base=createState();s.metrics=base.metrics;s.scenario=value;
    if(value==='timeout'){s.metrics[1].value=132;s.metrics[1].history=s.metrics[1].history.map((v,i)=>i>14?60+(i-14)*9:v);event(s,'Calendar outcome unresolved','Provider timeout after create. BookingDO retains pending reservations; reconcile by operation ID.','fail');}
    else if(value==='stale'){s.metrics.forEach(m=>m.age=92);event(s,'Telemetry heartbeat missing','Last complete window is stale. Missing measurements are inconclusive.','hold');}
    else if(value==='overlap'){s.metrics[3].value=1;s.metrics[3].history[23]=1;event(s,'Correctness guardrail breached','One confirmed overlap observed. Stop promotion and start traffic recovery; retain records for investigation.','fail');}
    else event(s,'Healthy provider scenario selected','Fresh, complete demo windows restored. Admission still needs matching receipts.','pass');
    s.phase='held';s.target=s.traffic;
  }
  if(action==='advance' && verdict(s)==='pass' && !['recovering','recovered'].includes(s.phase)) {s.target=Math.min(100,s.traffic<25?25:s.traffic<50?50:100);s.phase='observing';event(s,`Next cohort: ${s.target}%`,'Promotion authorized against current local demo evidence. Observed allocation will converge.');}
  if(action==='hold') {s.phase='held';s.target=s.traffic;event(s,'Rollout held','Current allocation retained; monitoring and durable operations continue.','hold');}
  if(action==='revert' && s.traffic>0) {s.phase='recovering';s.target=0;event(s,'Traffic recovery requested','New requests return to the prior compatible release. Existing sessions drain; data and calendar effects remain.','hold');}
  if(action==='reset')return createState();
  return s;
}
export function tick(previous) {
  if(previous.paused)return previous;
  const s=structuredClone(previous);s.tick++;
  for(const m of s.metrics){m.age=s.scenario==='stale'?m.age+3:3;if(s.scenario!=='stale')m.samples+=m.id==='calendar'?1:3;m.history.push(m.value*(1+Math.sin(s.tick*.7)*.05));m.history=m.history.slice(-24);}
  if(s.phase==='observing'&&verdict(s)!=='pass'){s.phase='held';s.target=s.traffic;event(s,'Promotion paused by gate','Evidence no longer satisfies the current release policy.','hold');}
  if(s.phase==='observing') {s.traffic=Math.min(s.target,s.traffic+5);if(s.traffic===s.target){s.phase=s.traffic===100?'complete':'held';event(s,`${s.traffic}% allocation observed`,'Cohort sample window remains under observation.','pass');}}
  if(s.phase==='recovering') {s.traffic=Math.max(0,s.traffic-5);if(s.traffic===0){s.phase='recovered';event(s,'Prior release allocation observed','Recovery is not declared healthy until a new Verify run and fresh recovery metrics are accepted.','hold');}}
  if(s.tick%4===0)event(s,'Operation receipt observed',s.scenario==='timeout'?'Calendar reconciliation still pending; participant reservations remain blocked.':'Deduplicated event projected; candidate-safe stream cursor advanced.');
  return s;
}
