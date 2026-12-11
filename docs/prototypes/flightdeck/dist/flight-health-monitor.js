(function(root){
  'use strict';
  const clone=x=>JSON.parse(JSON.stringify(x));
  const WINDOW=30, MIN_WINDOW=15, MIN_SAMPLES=200, FRESHNESS=8;
  const hash=s=>{let n=2166136261;for(const c of String(s)){n^=c.charCodeAt(0);n=Math.imul(n,16777619);}return n>>>0;};
  const percentile=(values,q)=>{if(!values.length)return null;const sorted=[...values].sort((a,b)=>a-b);return sorted[Math.max(0,Math.ceil(sorted.length*q)-1)];};
  function identity(run,leg){
    const recovered=leg.rollback?.status==='recovered';
    return {key:[run.id,leg.id,leg.attempt,recovered?leg.rollback.id:'candidate'].join('|'),artifactDigest:recovered?leg.rollback.restoreDigest:run.artifact?.digest||null,cohort:recovered?'Recovered baseline':'Candidate',recovered};
  }
  class FlightdeckHealthMonitor{
    constructor({flightPlans,now=()=>Date.now()}={}){this.flightPlans=flightPlans;this.now=now;this.records=new Map();this.modes=new Map();this.owners=new Map();this.lastClock=null;}
    currentOwners(){
      const owners=new Map();
      for(const run of this.flightPlans.runs())for(const leg of run.legs){
        if(leg.kind!=='deploy'||leg.startedAt==null||!leg.executionEpoch)continue;
        const key=run.systemId+'|'+leg.target,prior=owners.get(key);
        if(!prior||leg.executionEpoch>prior.leg.executionEpoch)owners.set(key,{run,leg});
      }
      return owners;
    }
    setMode(run,leg,mode){
      if(!['live','stale','low','regression'].includes(mode)||!run||leg?.kind!=='deploy')return {ok:false,reason:'Choose a deployment and a supported observation scenario.'};
      this.modes.set(identity(run,leg).key,mode);return {ok:true};
    }
    tick(){
      const clock=this.flightPlans.time;
      if(this.lastClock!=null&&clock<this.lastClock){this.records.clear();this.modes.clear();}
      this.lastClock=clock;this.owners=this.currentOwners();
      for(const {run,leg} of this.owners.values()){
        if(['unknown','reconciling','rolling_back','cancelled'].includes(leg.status))continue;
        const ident=identity(run,leg),mode=this.modes.get(ident.key)||'live';
        if(mode==='stale')continue;
        let record=this.records.get(ident.key);
        if(!record){record={...ident,runId:run.id,legId:leg.id,attempt:leg.attempt,target:leg.target,points:[],metricPoints:[],observedAt:null,observedAtWall:null};this.records.set(ident.key,record);}
        if(record.observedAt===clock)continue;
        const unhealthy=mode==='regression'||leg.status==='failed'&&!ident.recovered;
        const requests=mode==='low'?1:24,seed=hash(ident.key+':'+clock),latencies=[];
        let errors=0;
        for(let i=0;i<requests;i++){
          const n=hash(seed+':'+i);
          if(unhealthy?n%19===0:n%1997===0)errors++;
          latencies.push((unhealthy?580:190)+(n%(unhealthy?280:125)));
        }
        record.points.push({time:clock,requests,errors,latencies});
        record.points=record.points.filter(p=>p.time>=clock-WINDOW).slice(-64);
        record.observedAt=clock;record.observedAtWall=this.now();
        const values=this.aggregate(record,clock);
        record.metricPoints.push({time:clock,errors:values.errorRate,latency:values.p99});
        record.metricPoints=record.metricPoints.filter(p=>p.time>=clock-120).slice(-121);
      }
      if(this.records.size>300){const oldest=[...this.records.entries()].sort((a,b)=>(a[1].observedAt||0)-(b[1].observedAt||0));for(const [key] of oldest.slice(0,this.records.size-300))this.records.delete(key);}
    }
    aggregate(record,clock){
      const points=(record?.points||[]).filter(p=>p.time>=clock-WINDOW),requests=points.reduce((n,p)=>n+p.requests,0),errors=points.reduce((n,p)=>n+p.errors,0);
      return {requests,errors,errorRate:requests?errors/requests*100:null,p99:percentile(points.flatMap(p=>p.latencies),.99),windowSeconds:points.length>1?points.at(-1).time-points[0].time:0,windowStart:points[0]?.time??null,windowEnd:points.at(-1)?.time??null};
    }
    snapshot(run,leg){
      if(!run||!leg)return null;
      const ident=identity(run,leg),record=this.records.get(ident.key),clock=run.clock??this.flightPlans.time;
      const owner=this.currentOwners().get(run.systemId+'|'+leg.target),isCurrent=owner?.run.id===run.id&&owner?.leg.id===leg.id&&owner?.leg.attempt===leg.attempt&&owner?.leg.executionEpoch===leg.executionEpoch;
      const mode=this.modes.get(ident.key)||'live';
      const age=record?Math.max(0,clock-record.observedAt):null,stale=mode==='stale'||age!=null&&age>FRESHNESS;
      const pending=leg.kind!=='deploy'||leg.startedAt==null;
      const uncertain=['unknown','reconciling','rolling_back','cancelled'].includes(leg.status);
      // Values describe the last complete observation; freshness is checked separately.
      const values=this.aggregate(record,record?.observedAt??clock),enough=values.requests>=MIN_SAMPLES&&values.windowSeconds>=MIN_WINDOW;
      const historical=!!record&&!isCurrent;
      const reason=pending?'Runtime collection starts when this deployment is dispatched.':historical?'A newer attempt owns this target. Retained points describe this attempt only.':uncertain?'The provider outcome is unresolved or recovery is in progress. Health cannot qualify this operation.':stale?'The observation source is stale. Retained points cannot establish current health.':!record?'Waiting for the first simulated request observations.':!enough?'Collecting a complete window and enough requests.':'Current synthetic observations satisfy the coverage requirements.';
      const metrics=[['errors','Request error rate',values.errorRate,'%',.5],['latency','p99 latency',values.p99,'ms',500]].map(([id,name,value,unit,limit])=>({id,name,value,unit,limit,comparator:'max',verdict:pending||uncertain||!record?'inconclusive':stale||historical?'stale':!enough?'inconclusive':value>limit?'fail':'pass',samples:values.requests,errorCount:id==='errors'?values.errors:null,requiredSamples:MIN_SAMPLES,windowSeconds:values.windowSeconds,requiredWindowSeconds:MIN_WINDOW,lastSampleAt:record?.observedAt??null,series:(record?.metricPoints||[]).map(p=>({time:p.time,value:p[id]})),queryRevision:'flightdeck-dataflare-demo/v1',artifactDigest:ident.artifactDigest}));
      const status=pending||!record?'unavailable':uncertain?'inconclusive':stale||historical?'stale':metrics.some(m=>m.verdict==='fail')?'fail':metrics.every(m=>m.verdict==='pass')?'pass':'inconclusive';
      return clone({mode:'local_simulation',source:'Dataflare demo adapter',connected:false,status,reason:status==='fail'?'A qualified synthetic observation window breaches the displayed policy.':reason,scenario:mode,observedAt:record?.observedAt??null,observedAtWall:record?.observedAtWall??null,freshnessSeconds:age,metrics,cohort:ident.cohort,artifactDigest:ident.artifactDigest,runId:run.id,legId:leg.id,attempt:leg.attempt,executionEpoch:leg.executionEpoch||null,isCurrent:!!isCurrent,historical,windowStart:values.windowStart,windowEnd:values.windowEnd,requests:values.requests,errors:values.errors,policyEffect:'Display-only observation policy; this adapter does not grant clearance or trigger deployment actions.',historyNote:'Points are sampled while this browser demo runs. No pre-session history is generated.'});
    }
  }
  if(typeof module!=='undefined'&&module.exports)module.exports=FlightdeckHealthMonitor;
  root.RunwayHealthMonitor = root.FlightdeckHealthMonitor =FlightdeckHealthMonitor;
})(typeof globalThis!=='undefined'?globalThis:this);
