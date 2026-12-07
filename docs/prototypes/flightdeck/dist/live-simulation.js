(function (root) {
  'use strict';

  const clone = value => JSON.parse(JSON.stringify(value));
  const clamp = (value, minimum, maximum) => Math.max(minimum, Math.min(maximum, value));
  const round = (value, digits = 1) => Number(value.toFixed(digits));
  const scenarios = [
    {id:'isolation-ready',name:'Resolve isolated system',start:0,end:7,dependencies:['gateway','session','orders','assets','ledger'],assertions:6,description:'Confirm preview bindings, scoped identities, schema and approved dataset revision.'},
    {id:'checkout',name:'Complete a real checkout',start:7,end:25,dependencies:['browser','web','gateway','session','orders','queue'],assertions:8,description:'Browser submits a cart through application services and observes the persisted order.'},
    {id:'idempotency',name:'Lose the commit response',start:18,end:43,dependencies:['gateway','orders','queue','consumer'],assertions:5,description:'Commit succeeds, response is lost, and the same idempotency key is retried.'},
    {id:'redelivery',name:'Redeliver the receipt job',start:25,end:49,dependencies:['queue','consumer','ledger','outbox'],assertions:5,description:'Duplicate delivery must preserve a single ledger entry and a single notification.'},
    {id:'objects',name:'Render receipts from object storage',start:30,end:51,dependencies:['browser','web','assets'],assertions:4,description:'Resolve signed object references and check rendered documents against the safe manifest.'},
    {id:'tenant-boundary',name:'Cross the tenant boundary',start:40,end:59,dependencies:['gateway','session','orders','ledger'],assertions:6,description:'A tenant-A identity requests tenant-B data; every observed result must remain scoped.'},
    {id:'recovery',name:'Recover a stopped consumer',start:44,end:65,dependencies:['queue','consumer','ledger','payments','outbox'],assertions:5,description:'Restart the consumer and verify bounded completion after the injected fault heals.'},
    {id:'load',name:'Hold under concurrent traffic',start:51,end:72,dependencies:['browser','web','gateway','session','orders','queue'],assertions:7,description:'Exercise representative tenant sizes, contention and queue pressure with real requests.'}
  ];
  const nodeDefinitions = [
    {id:'browser',name:'Browser fleet',kind:'Test driver',provider:'Playwright',fidelity:'Real browser',version:'journeys/v12',detail:'Four browser workers execute checkout, receipt and permission journeys.'},
    {id:'web',name:'Checkout web',kind:'Frontend',provider:'Vercel preview',fidelity:'Real application',version:'31d8e42',detail:'The candidate frontend renders and submits actual application requests.'},
    {id:'gateway',name:'Orders API',kind:'API',provider:'Cloudflare Worker',fidelity:'Real application',version:'9c4ea71',detail:'Named preview Worker with explicit D1, R2 and Queue bindings.'},
    {id:'session',name:'Cart sessions',kind:'Stateful service',provider:'Durable Objects',fidelity:'Real provider',version:'session/v9',detail:'Preview-scoped objects preserve session state and serialize cart updates.'},
    {id:'orders',name:'Orders database',kind:'Database',provider:'D1',fidelity:'Real provider',version:'staging-41',detail:'Isolated materialization of the approved safe baseline. Native branching is not assumed.'},
    {id:'queue',name:'Receipt jobs',kind:'Queue',provider:'Cloudflare Queues',fidelity:'Real provider',version:'queue/pr-148',detail:'Separate preview queue with at-least-once delivery and a scoped consumer.'},
    {id:'consumer',name:'Receipt worker',kind:'Async service',provider:'Kubernetes / Helm',fidelity:'Real application',version:'7bd01a8',detail:'Actual consumer image in the preview namespace; restart and redelivery are exercised.'},
    {id:'assets',name:'Receipt assets',kind:'Object store',provider:'R2',fidelity:'Real provider',version:'objects-41',detail:'Approved object manifest with sanitized documents and valid application references.'},
    {id:'ledger',name:'Ledger',kind:'Database',provider:'Postgres',fidelity:'Real provider',version:'ledger-safe-19',detail:'Isolated safe dataset with representative account shapes and transaction constraints.'},
    {id:'payments',name:'Payment gateway',kind:'External integration',provider:'Provider sandbox',fidelity:'Provider sandbox',version:'qualification/v6',detail:'Success, decline and retry behavior are qualified; live settlement remains excluded.'},
    {id:'outbox',name:'Mail capture',kind:'Side-effect sink',provider:'Stateful emulator',fidelity:'Stateful emulator',version:'outbox/v4',detail:'Captures actual notification attempts and preserves duplicates for evaluation.'}
  ];
  const edgeDefinitions = [
    ['browser-web','browser','web','browser navigation'],['web-gateway','web','gateway','HTTP request'],
    ['gateway-session','gateway','session','session RPC'],['gateway-orders','gateway','orders','SQL'],
    ['gateway-queue','gateway','queue','enqueue'],['gateway-assets','gateway','assets','object write'],
    ['queue-consumer','queue','consumer','delivery'],['consumer-ledger','consumer','ledger','transaction'],
    ['consumer-payments','consumer','payments','sandbox API'],['consumer-outbox','consumer','outbox','notification'],
    ['web-assets','web','assets','object read']
  ].map(([id,source,target,kind])=>({id,source,target,kind}));

  class BranchlineSimulation {
    constructor(options = {}) {
      this.time = 0;
      this.fraction = 0;
      this.eventSequence = 0;
      this.traceSequence = 0;
      this.runSequence = 2842;
      this.generationSequence = 7;
      this.events = [];
      this.traces = [];
      this.history = [];
      this.totals = Object.fromEntries(nodeDefinitions.map(n=>[n.id,0]));
      this.paused = false;
      this.preview = this.newPreview(options.candidate === 'broken' ? 'broken' : 'fixed');
      this.rollout = this.newRollout();
      this.metrics = this.calculateRolloutMetrics();
      this.series = [];
      for (let i = -45; i <= 0; i++) {
        this.series.push(this.seriesPoint(i, this.calculateRolloutMetrics(i)));
      }
      this.emit('preview','run.started','Preview system is running','The browser fleet, application services and scoped dependencies are under observation.','blue');
      this.emit('rollout','observation.started','10% canary under observation','Production admission evidence run-2816 is pinned. This exposure step still needs fresh operational evidence.','blue');
      this.refreshPreview();
      this.refreshGraph();
      this.makeTrace();
    }

    newPreview(candidate) {
      return {runId:'run-'+this.runSequence++,generation:this.generationSequence++,startedAt:this.time,candidate,candidateDigest:candidate==='broken'?'7dd32e1':'8fa26d9',elapsed:0,duration:72,status:'running',phase:'Resolve isolated system',progress:0,passed:0,failed:0,total:8,scenarios:[],fault:null,claims:[],violations:[],manualFault:null,markers:[],completedAt:null};
    }

    newRollout() {
      return {id:'2026.12.05.3',state:'observing',desired:10,observed:9.8,blueArtifact:'8a04e12',greenArtifact:'8fa26d9',admissionEvidence:'run-2816',allocationUnit:'Eligible tenant cohorts',stage:0,stageStartedAt:this.time-20,window:{elapsed:20,required:60,requests:764,requiredRequests:2000,tenants:24,requiredTenants:50},gate:{status:'observing',reasons:['Observation window is incomplete','Green coverage is below the policy requirement']},regression:null,shiftStartedAt:null,shiftFrom:9.8,recoveryStartedAt:null,pausedFrom:null,command:null,recoverySteps:[],stageHistory:[],policy:{maxErrorRate:.5,maxLatencyP95:350,maxQueueAge:30,minCheckoutSuccess:98},schema:'v18 · compatible expansion',completedWrites:'Preserved'};
    }

    emit(scope,type,title,detail,tone='neutral') {
      this.events.unshift({id:'evt-'+(++this.eventSequence),time:this.time,scope,type,title,detail,tone});
      this.events=this.events.slice(0,100);
    }

    scenarioFails(id) {
      return (this.preview.candidate==='broken'&&['idempotency','redelivery'].includes(id)) ||
        (this.preview.violations.includes('tenant-leak')&&id==='tenant-boundary');
    }

    currentFault() {
      const p=this.preview;
      if(p.status!=='running')return null;
      if(p.manualFault&&p.elapsed>=p.manualFault.start&&p.elapsed<p.manualFault.end)return {...p.manualFault,status:'active'};
      if(p.elapsed>=22&&p.elapsed<34)return {type:'lost-response',name:'Lost commit response',status:'active',start:22,end:34,source:'scenario',target:'gateway-orders',expected:true};
      if(p.elapsed>=45&&p.elapsed<51)return {type:'consumer-restart',name:'Consumer restart',status:'active',start:45,end:51,source:'scenario',target:'queue-consumer',expected:true};
      return null;
    }

    refreshPreview() {
      const p=this.preview;
      p.fault=this.currentFault();
      p.scenarios=scenarios.map(def=>{
        let status=p.elapsed<def.start?'pending':p.elapsed<def.end?'running':this.scenarioFails(def.id)?'failed':'passed';
        return {...def,status,duration:def.end-def.start,elapsed:clamp(p.elapsed-def.start,0,def.end-def.start),progress:round(clamp((p.elapsed-def.start)/(def.end-def.start),0,1)*100),evidence:status==='passed'?`${def.assertions} assertions observed` :status==='failed'?def.id==='tenant-boundary'?'Cross-tenant response observed':'Duplicate notification attempt observed':status==='running'?'Collecting execution history':'Waiting for scenario prerequisites'};
      });
      p.passed=p.scenarios.filter(s=>s.status==='passed').length;
      p.failed=p.scenarios.filter(s=>s.status==='failed').length;
      p.progress=round(p.elapsed/p.duration*100);
      const phase=p.elapsed<7?'Resolve isolated system':p.elapsed<22?'Browser checkout journey':p.elapsed<34?'Drop response after commit':p.elapsed<45?'Retry and duplicate delivery':p.elapsed<51?'Restart the async consumer':p.elapsed<65?'Observe recovery and tenant isolation':p.elapsed<72?'Evaluate the complete history':p.failed?'Verification rejected':'Verification accepted';
      p.phase=phase;
      p.evidence={idempotencyKey:'demo-inv-2048',invoiceCount:p.elapsed>=13?1:0,ledgerEntryCount:p.elapsed>=30?1:0,notificationCount:p.elapsed>=36&&p.candidate==='broken'?2:p.elapsed>=30?1:0,deliveryAttempts:p.elapsed>=27?2:p.elapsed>=13?1:0,dedupe:p.elapsed>=36?(p.candidate==='broken'?'duplicate escaped':'duplicate suppressed'):'awaiting redelivery',receipts:[...(p.elapsed>=30?[{id:'mail-2048-a',time:p.startedAt+30,destination:'preview-outbox',outcome:'sent',invoice:'demo-inv-2048'}]:[]),...(p.elapsed>=36&&p.candidate==='broken'?[{id:'mail-2048-b',time:p.startedAt+36,destination:'preview-outbox',outcome:'duplicate',invoice:'demo-inv-2048'}]:[])]};
      p.claims=[
        {id:'one-order',name:'One order per idempotency key',status:p.elapsed<43?'observing':'passed',evidence:p.elapsed<43?'Checking retry history':'SQL history contains exactly one committed order.'},
        {id:'one-notification',name:'One notification per invoice',status:p.elapsed<49?'observing':p.candidate==='broken'?'failed':'passed',evidence:p.elapsed<49?'Captured outbox is observing send attempts':p.candidate==='broken'?'Two sends for demo-inv-2048: attempt 1 and retry.':'One notification send across both delivery attempts.'},
        {id:'tenant-scope',name:'No cross-tenant response',status:p.elapsed<59?'observing':p.violations.includes('tenant-leak')?'failed':'passed',evidence:p.elapsed<59?'Exercising role and tenant fixtures':p.violations.includes('tenant-leak')?'Tenant-A request received a tenant-B object.':'Unauthorized identities received no foreign records.'},
        {id:'recovery-bound',name:'Work completes within the recovery budget',status:p.elapsed<65?'observing':'passed',evidence:p.elapsed<65?'Recovery clock starts after the fault heals':'Backlog drained 14s after recovery; budget is 30s.'},
        {id:'external-scope',name:'Live payment settlement',status:'excluded',evidence:'Provider sandbox qualifies selected API behavior only.'}
      ];
    }

    stepPreview() {
      const p=this.preview;
      if(p.status!=='running')return;
      const oldFault=p.fault?.type;
      p.elapsed=Math.min(p.duration,p.elapsed+1);
      if(p.elapsed===22){p.markers.push({time:this.time,elapsed:p.elapsed,type:'fault',label:'Commit response lost'});this.emit('preview','fault.injected','Commit succeeded. Response dropped.','The client cannot know whether the write committed, so the application must handle a retry.','amber');}
      if(p.elapsed===27){this.emit('preview','delivery.repeated','Same invoice delivered again','The scoped queue delivers the same idempotency key to the receipt worker.','amber');}
      if(p.elapsed===36&&p.candidate==='broken'){p.violations.push('duplicate-notification');p.markers.push({time:this.time,elapsed:p.elapsed,type:'violation',label:'Duplicate notification'});this.emit('preview','side_effect.duplicated','Duplicate notification captured','The real consumer sent again after redelivery. A canned-success mock would not expose the send history.','red');}
      if(p.elapsed===45)this.emit('preview','consumer.stopped','Consumer interrupted','Queued work remains visible while the preview consumer is restarted.','amber');
      if(p.elapsed===51)this.emit('preview','consumer.recovered','Consumer resumed','Recovery timing starts after the service becomes available.','green');
      if(p.manualFault&&p.elapsed===p.manualFault.end)this.emit('preview','fault.healed',p.manualFault.name+' healed','The evaluator continues observing the system after the fault is removed.','green');
      this.refreshPreview();
      const immediateIds=new Set(p.scenarios.filter(s=>s.status==='running'&&s.start===p.elapsed).map(s=>s.id));
      if(oldFault!==p.fault?.type){
        const relevant={
          'lost-response':['checkout','idempotency'],
          'consumer-restart':['redelivery','recovery'],
          'queue-delay':['redelivery','recovery'],
          'db-latency':['isolation-ready','checkout','idempotency','tenant-boundary','load'],
          'tenant-leak':['tenant-boundary']
        };
        for(const id of [...(relevant[oldFault]||[]),...(relevant[p.fault?.type]||[])])if(p.scenarios.some(s=>s.id===id&&s.status==='running'))immediateIds.add(id);
      }
      for(const id of immediateIds)this.makeTrace(id);
      const newlyFinished=p.scenarios.filter(s=>s.end===p.elapsed);
      for(const scenario of newlyFinished)this.emit('preview','scenario.'+scenario.status,scenario.name,scenario.evidence,scenario.status==='failed'?'red':'green');
      if(p.elapsed===p.duration){p.status=p.failed?'failed':'passed';p.fault=null;p.completedAt=this.time;p.phase=p.failed?'Verification rejected':'Verification accepted';this.emit('preview','run.'+p.status,p.failed?'Preview acceptance rejected':'Preview acceptance verified',`${p.passed}/${p.total} scenarios accepted. The verdict is bound to ${p.candidateDigest}, staging-41 and generation ${p.generation}.`,p.failed?'red':'green');}
    }

    activeNodeIds() {
      const p=this.preview;
      return new Set(p.scenarios.filter(s=>s.status==='running').flatMap(s=>s.dependencies));
    }

    refreshGraph() {
      const p=this.preview,active=this.activeNodeIds(),fault=this.currentFault(),t=this.time;
      const load=p.elapsed>=51&&p.status==='running'?1.8:1;
      const rates={browser:6,web:42,gateway:38,session:27,orders:64,queue:12,consumer:12,assets:26,ledger:16,payments:5,outbox:8};
      const latency={browser:240,web:24,gateway:36,session:9,orders:12,queue:6,consumer:43,assets:18,ledger:19,payments:185,outbox:7};
      this.nodes=nodeDefinitions.map((n,i)=>{
        const running=active.has(n.id);
        let rps=running?rates[n.id]*load*(1+.08*Math.sin(t/3+i)):p.status==='running'?0:1;
        let ms=latency[n.id]*(1+.08*Math.sin(t/4+i));
        let error=0,status=running?'active':p.status==='running'?'idle':'healthy';
        if(fault?.type==='db-latency'&&['orders','gateway'].includes(n.id)){ms*=n.id==='orders'?18:7;status='degraded';}
        if(fault?.type==='lost-response'&&n.id==='gateway'){error=14.2;status='fault';}
        if(['queue-delay','consumer-restart'].includes(fault?.type)&&n.id==='consumer'){rps=0;status='interrupted';ms=0;}
        if(['queue-delay','consumer-restart'].includes(fault?.type)&&n.id==='queue'){status='backlogged';ms=3200;}
        if(p.candidate==='broken'&&p.elapsed>=36&&n.id==='outbox'){status='violated';error=16.7;}
        if(p.violations.includes('tenant-leak')&&['gateway','orders'].includes(n.id)){status='violated';}
        return {...n,status,active:running,requestsPerSecond:round(rps),latencyMs:round(ms),errorRate:round(error,2),requests:Math.round(this.totals[n.id]),version:n.id==='gateway'&&p.candidate==='broken'?'7dd32e1':n.version,context:p.runId};
      });
      const byId=Object.fromEntries(this.nodes.map(n=>[n.id,n]));
      this.edges=edgeDefinitions.map(e=>{
        const from=byId[e.source],to=byId[e.target];
        const activeEdge=from.active&&to.active;
        const blocked=fault?.target===e.id;
        return {...e,active:activeEdge,rate:round(activeEdge?Math.min(from.requestsPerSecond,to.requestsPerSecond):0),latencyMs:to.latencyMs,status:blocked?'fault':activeEdge?'active':'idle',fault:blocked?fault.type:null};
      });
    }

    makeTrace(scenarioId=null) {
      const p=this.preview;
      if(p.status!=='running')return;
      const active=p.scenarios.filter(s=>s.status==='running');
      const currentFault=this.currentFault();
      const duplicateWindow=p.candidate==='broken'&&p.elapsed>=36&&p.elapsed<43;
      const faultScenario=duplicateWindow||currentFault?.type==='lost-response'||currentFault?.type==='db-latency'
        ? active.find(s=>s.id==='idempotency')
        : ['queue-delay','consumer-restart'].includes(currentFault?.type)
          ? active.find(s=>s.id==='recovery')||active.find(s=>s.id==='redelivery')
          : currentFault?.type==='tenant-leak'?active.find(s=>s.id==='tenant-boundary'):null;
      const scenario=scenarioId?active.find(s=>s.id===scenarioId):faultScenario||active[Math.max(0,Math.floor(p.elapsed/3)-1)%Math.max(1,active.length)]||p.scenarios[0];
      if(!scenario)return;
      const faultScope={
        'lost-response':['checkout','idempotency'],
        'queue-delay':['redelivery','recovery'],
        'consumer-restart':['redelivery','recovery'],
        'db-latency':['isolation-ready','checkout','idempotency','tenant-boundary','load'],
        'tenant-leak':['tenant-boundary']
      };
      const fault=currentFault&&faultScope[currentFault.type]?.includes(scenario.id)?currentFault:null;
      const async=['redelivery','recovery'].includes(scenario.id)||(duplicateWindow&&scenario.id==='idempotency');
      const duplicate=duplicateWindow&&['idempotency','redelivery'].includes(scenario.id);
      const dbDelay=fault?.type==='db-latency';
      let spans;
      if(scenario.id==='isolation-ready'){
        spans=[
          {name:'preview.readiness',service:'gateway',start:0,duration:dbDelay?520:126},
          {name:'binding.identity.verify',service:'session',start:8,duration:14},
          {name:'schema + dataset revision · read only',service:'orders',start:27,duration:dbDelay?430:23},
          {name:'safe object manifest · HEAD',service:'assets',start:dbDelay?465:58,duration:19},
          {name:'ledger scope + schema · read only',service:'ledger',start:dbDelay?491:84,duration:24}
        ];
      }else if(async){
        if(['queue-delay','consumer-restart'].includes(fault?.type)){
          spans=[
            {name:'receipt.delivery.attempt',service:'queue',start:0,duration:1600},
            {name:'consumer unavailable · retry pending',service:'consumer',start:12,duration:1570,status:'error',detail:'Work remains queued; no ledger write or notification send occurred.'},
            {name:'delivery.retry.scheduled',service:'queue',start:1585,duration:10}
          ];
        }else if(duplicate){
          spans=[
            {name:'receipt.redelivery',service:'consumer',start:0,duration:250},
            {name:'invoice.lookup · already committed',service:'ledger',start:12,duration:22},
            {name:'dedupe.check · failed',service:'consumer',start:39,duration:31,status:'error',detail:'The handler failed to suppress an already completed side effect.'},
            {name:'prior notification receipt · lookup',service:'outbox',start:78,duration:18},
            {name:'notification.send · duplicate',service:'outbox',start:225,duration:13,status:'error',detail:'Second send for the same invoice; the earlier receipt is retained.'}
          ];
        }else if(p.elapsed<30){
          spans=[{name:'receipt.prepare',service:'consumer',start:0,duration:73},{name:'idempotency.read',service:'ledger',start:8,duration:18},{name:'notification.prepare · not sent',service:'outbox',start:35,duration:21}];
        }else{
          spans=[
            {name:'receipt.resume',service:'consumer',start:0,duration:124},
            {name:'invoice.lookup · already committed',service:'ledger',start:12,duration:22},
            {name:'notification.receipt.lookup',service:'outbox',start:42,duration:16},
            {name:'duplicate side effect suppressed',service:'consumer',start:66,duration:11,detail:'The existing notification receipt prevents another send.'},
            {name:'delivery.acknowledge',service:'queue',start:96,duration:13}
          ];
        }
      }else if(scenario.id==='objects'){
        spans=[{name:'GET /receipts/demo-2048',service:'web',start:0,duration:94},{name:'manifest.resolve',service:'assets',start:12,duration:18},{name:'safe object.fetch',service:'assets',start:34,duration:38},{name:'document.render + assert',service:'browser',start:74,duration:20}];
      }else if(scenario.id==='tenant-boundary'){
        const leaked=p.violations.includes('tenant-leak');
        spans=[
          {name:'GET /orders/tenant-B · identity tenant-A',service:'gateway',start:0,duration:86},
          {name:'identity.scope',service:'session',start:8,duration:12},
          {name:leaked?'tenant filter bypassed':'tenant-scoped lookup · no result',service:'orders',start:27,duration:24,status:leaked?'error':'ok',detail:leaked?'Injected scope failure returned a foreign tenant record.':'The lookup remains restricted to the caller’s tenant.'},
          {name:leaked?'foreign response detected':'403 response · expected',service:'gateway',start:62,duration:16,status:leaked?'error':'ok'}
        ];
      }else if(scenario.id==='load'){
        spans=[
          {name:'POST /cart/quote · concurrent probe',service:'web',start:0,duration:dbDelay?610:196},
          {name:'pricing.quote',service:'gateway',start:9,duration:dbDelay?581:170},
          {name:'cart.read',service:'session',start:21,duration:18},
          {name:'pricing + inventory · read only',service:'orders',start:48,duration:dbDelay?430:34},
          {name:'queue.backlog.observe',service:'queue',start:dbDelay?488:104,duration:12},
          {name:'quote.response',service:'gateway',start:dbDelay?565:164,duration:18}
        ];
      }else if(p.elapsed<13){
        spans=[
          {name:'GET /checkout',service:'browser',start:0,duration:188},
          {name:'checkout.render',service:'web',start:8,duration:160},
          {name:'cart.validate',service:'gateway',start:22,duration:112},
          {name:'cart.read',service:'session',start:36,duration:16},
          {name:'pricing + inventory · read only',service:'orders',start:62,duration:24},
          {name:'submit.ready · order not yet sent',service:'browser',start:156,duration:20}
        ];
      }else{
        const retry=scenario.id==='idempotency';
        spans=[
          {name:retry?'POST /checkout · same idempotency key':'POST /checkout',service:'web',start:0,duration:dbDelay?618:244},
          {name:retry?'orders.create · retry':'orders.create',service:'gateway',start:12,duration:dbDelay?584:210},
          {name:'cart.get',service:'session',start:21,duration:14},
          {name:retry?'idempotency.lookup · committed order':'INSERT order · committed',service:'orders',start:42,duration:dbDelay?430:26},
          {name:retry?'receipt.job.lookup · existing':'receipt.enqueue',service:'queue',start:dbDelay?482:83,duration:18},
          {name: fault?.type==='lost-response'?'response dropped':'HTTP response',service:'gateway',start:dbDelay?576:199,duration:22,status:fault?.type==='lost-response'?'error':'ok',detail:fault?.type==='lost-response'?'The original order was committed before the transport loss.':'Observed application response.'}
        ];
      }
      spans=spans.map((span,index)=>({id:'span-'+this.traceSequence+'-'+index,status:'ok',detail:'Observed in the simulated execution history.',...span}));
      const status=spans.some(s=>s.status==='error')?'error':'ok';
      this.traces.unshift({id:'trc-'+(++this.traceSequence).toString(16).padStart(6,'0'),time:this.time,runId:p.runId,scenario:scenario.id,scenarioName:scenario.name,status,latencyMs:Math.max(...spans.map(s=>s.start+s.duration)),spans,expectedFault:['lost-response','queue-delay','consumer-restart'].includes(fault?.type),candidate:p.candidateDigest,tenant:'tenant-demo-127'});
      this.traces=this.traces.slice(0,160);
    }

    calculateRolloutMetrics(atTime=this.time) {
      const r=this.rollout,t=atTime;
      const base=405+19*Math.sin(t/8)+8*Math.sin(t/3);
      const regression=r.regression;
      let severity=regression?clamp((t-regression.startedAt)/7,0,1):0;
      if(r.state==='recovering')severity*=clamp(r.observed/Math.max(1,r.shiftFrom),0,1);
      if(r.state==='recovered')severity=0;
      const greenFactor=r.observed/100;
      return {
        blue:{available:r.observed<100,errorRate:round(.17+.025*Math.sin(t/6),2),latencyP95:Math.round(208+9*Math.sin(t/4)),queueAge:round(3.4+.5*Math.sin(t/5)),checkoutSuccess:round(98.75+.09*Math.sin(t/7),2),rps:round(base*(1-greenFactor))},
        green:{available:r.observed>0,errorRate:round(.2+.024*Math.sin(t/7+1)+severity*2.75,2),latencyP95:Math.round(218+11*Math.sin(t/5+2)+severity*563),queueAge:round(4.4+.6*Math.sin(t/5+1)+severity*20),checkoutSuccess:round(98.62+.11*Math.sin(t/8)-severity*4.6,2),rps:round(base*greenFactor)}
      };
    }

    seriesPoint(time,metrics=this.metrics,marker=null) {
      return {time,blue:clone(metrics.blue),green:clone(metrics.green),exposure:round(this.rollout.observed,1),target:this.rollout.desired,marker};
    }

    refreshGate() {
      const r=this.rollout,m=this.metrics.green;
      if(r.state==='recovering'||r.state==='recovered'){r.gate={status:r.state==='recovered'?'recovered':'recovering',reasons:r.state==='recovered'?[]:['Awaiting Blue traffic, consumer ownership and health observations']};return;}
      const failed=[];
      if(m.errorRate>r.policy.maxErrorRate)failed.push('Green error rate exceeds 0.5%');
      if(m.latencyP95>r.policy.maxLatencyP95)failed.push('Green p95 exceeds 350ms');
      if(m.queueAge>r.policy.maxQueueAge)failed.push('Pending work exceeds 30s');
      if(m.checkoutSuccess<r.policy.minCheckoutSuccess)failed.push('Checkout success below 98%');
      if(failed.length){
        if(r.state!=='degraded'){r.state='degraded';this.emit('rollout','gate.failed','Expansion automatically held',failed.join(' · '),'red');}
        r.gate={status:'failed',reasons:failed};return;
      }
      if(r.state==='paused'){r.gate={status:'paused',reasons:['Operator paused expansion; current allocation stays in place']};return;}
      if(r.state==='shifting'){r.gate={status:'converging',reasons:['Observed allocation has not converged to the target']};return;}
      const pending=[];
      if(r.window.elapsed<r.window.required)pending.push('Fresh stage observation window is incomplete');
      if(r.window.requests<r.window.requiredRequests)pending.push('Green request coverage is below 2,000');
      if(r.window.tenants<r.window.requiredTenants)pending.push('Green tenant coverage is below 50');
      r.gate={status:pending.length?'observing':'passed',reasons:pending};
      if(!pending.length&&r.state==='observing'){
        r.state=r.desired===100?'stable':'gate-ready';
        r.command='Stage health verified';
        this.emit('rollout','stage.qualified',r.desired===100?'Release stabilized':'Fresh stage evidence qualified',`${r.window.elapsed}s observed · ${r.window.requests} requests · ${r.window.tenants} tenants. The next exposure decision is available.`,'green');
      }
    }

    stepRollout() {
      const r=this.rollout;
      if(r.state==='shifting'){
        const progress=clamp((this.time-r.shiftStartedAt)/9,0,1);
        r.observed=round(r.shiftFrom+(r.desired-r.shiftFrom)*progress,1);
        if(progress===1){r.state='observing';r.observed=r.desired;r.stageStartedAt=this.time;r.command='Allocation converged; collecting new stage evidence';this.emit('rollout','allocation.converged','Observed allocation reached the target',`Green serves ${r.observed}% of tenant cohorts. A fresh observation window starts now.`,'blue');}
      }
      if(r.state==='recovering'){
        const age=this.time-r.recoveryStartedAt;
        r.observed=round(r.shiftFrom*(1-clamp(age/16,0,1)),1);
        const names=['Stop new Green assignments','Stop Green dispatch','Drain owned consumer work','Observe Blue traffic','Confirm application recovery'];
        r.recoverySteps=names.map((name,index)=>({name,status:age>=[1,3,7,16,22][index]?'verified':age>=[0,1,3,7,16][index]?'running':'pending'}));
        if(age===7)this.emit('rollout','consumer.handoff','Background ownership transferred','Green-owned work drained. Blue now owns new dispatch.','green');
        if(age>=22){r.observed=0;r.state='recovered';r.command='Recovery verified';r.regression=null;this.emit('rollout','recovery.verified','Traffic and application health recovered','Blue is serving the system. Compatible schema v18 and completed writes remain in place.','green');}
      }
      this.metrics=this.calculateRolloutMetrics();
      if(['observing','gate-ready','stable','paused'].includes(r.state)){
        r.window.elapsed++;
        r.window.requests+=Math.round(this.metrics.green.rps);
        r.window.tenants=Math.min(327,Math.max(r.window.tenants,Math.floor(r.window.requests/31)));
      }
      this.refreshGate();
      this.series.push(this.seriesPoint(this.time));
      this.series=this.series.slice(-180);
    }

    advance(deltaSeconds=1) {
      if(this.paused)return this.snapshot();
      if(!Number.isFinite(deltaSeconds)||deltaSeconds<0)throw new Error('advance requires nonnegative finite simulated seconds');
      this.fraction+=Math.min(deltaSeconds,3600);
      while(this.fraction>=1){
        this.fraction--;
        this.time++;
        this.stepPreview();
        this.stepRollout();
        this.refreshGraph();
        for(const n of this.nodes){this.totals[n.id]+=n.requestsPerSecond;n.requests=Math.round(this.totals[n.id]);}
        if(this.time%3===0)for(const scenario of this.preview.scenarios.filter(s=>s.status==='running'))this.makeTrace(scenario.id);
      }
      return this.snapshot();
    }

    archivePreview() {
      const p=this.preview;
      const archived=clone(p);
      archived.status=p.status==='running'?'superseded':p.status;
      archived.completedAt=p.completedAt??this.time;
      archived.archivedAt=this.time;
      this.history.unshift(archived);
      this.history=this.history.slice(0,12);
    }

    command(action,payload={}) {
      const value=typeof payload==='string'?payload:payload.type||payload.candidate||payload.value;
      if(action==='pause'||action==='pause-simulation'){this.paused=true;return this.snapshot();}
      if(action==='resume'||action==='resume-simulation'){this.paused=false;return this.snapshot();}
      if(action==='start-preview'||action==='reset-preview'||action==='set-candidate'){
        const candidate=value==='broken'||payload.broken?'broken':action==='set-candidate'?'fixed':this.preview.candidate;
        this.archivePreview();this.preview=this.newPreview(candidate);this.totals=Object.fromEntries(nodeDefinitions.map(n=>[n.id,0]));
        this.emit('preview','run.started',candidate==='broken'?'Broken candidate under test':'New preview run started',`${this.preview.runId} · generation ${this.preview.generation} · staging-41 remains pinned.`,'blue');
        this.refreshPreview();this.refreshGraph();this.makeTrace();
      }else if(action==='inject-fault'){
        const types={
          'lost-response':{name:'Lost commit response',target:'gateway-orders'},
          'queue-delay':{name:'Queue delivery delay',target:'queue-consumer'},
          'db-latency':{name:'Database latency spike',target:'gateway-orders'},
          'tenant-leak':{name:'Tenant boundary violation',target:'gateway-orders'}
        };
        const type=value||'lost-response';if(!types[type])throw new Error('Unsupported preview fault: '+type);
        if(this.preview.status!=='running'){this.archivePreview();this.preview=this.newPreview(this.preview.candidate);}
        this.preview.manualFault={type,...types[type],start:this.preview.elapsed,end:this.preview.elapsed+14,source:'operator',expected:type!=='tenant-leak'};
        if(type==='tenant-leak'&&!this.preview.violations.includes(type))this.preview.violations.push(type);
        this.preview.markers.push({time:this.time,elapsed:this.preview.elapsed,type:'fault',label:types[type].name});
        this.emit('preview','fault.injected',types[type].name+' injected','The fault changes dependency behavior; its effects are visible in traces and acceptance evidence.',type==='tenant-leak'?'red':'amber');
        this.refreshPreview();this.refreshGraph();this.makeTrace();
      }else if(action==='heal-fault'){
        this.preview.manualFault=null;this.emit('preview','fault.healed','Operator fault removed','Recorded violations remain in this run’s history. Recovery is observed separately.','green');this.refreshPreview();this.refreshGraph();
      }else if(action==='launch-rollout'||action==='advance-rollout'){
        const r=this.rollout;
        if(r.gate.status!=='passed'||!['gate-ready','stable'].includes(r.state))return {ok:false,reason:'The current stage must satisfy health, observation and coverage gates.',...this.snapshot()};
        if(r.desired===100)return {ok:false,reason:'The release is already fully exposed.',...this.snapshot()};
        const next=Number(payload.target)||(r.desired<25?25:r.desired<50?50:100);
        if(next<=r.desired||![25,50,100].includes(next))return {ok:false,reason:'Choose the next qualified exposure target.',...this.snapshot()};
        r.stageHistory.push({target:r.desired,observed:r.observed,window:clone(r.window),qualifiedAt:this.time});
        r.stage++;r.shiftFrom=r.observed;r.desired=next;r.state='shifting';r.shiftStartedAt=this.time;r.command='Applying requested tenant allocation';r.window={...r.window,elapsed:0,requests:0,tenants:0};
        this.emit('rollout','allocation.requested',`Green target set to ${next}%`,'Observed exposure converges independently. Prior-stage samples cannot qualify the new stage.','blue');
        this.series[this.series.length-1].marker={type:'exposure',label:next+'% target'};this.refreshGate();
      }else if(action==='pause-rollout'){
        const r=this.rollout;if(['recovering','recovered','degraded'].includes(r.state))return this.snapshot();
        r.pausedFrom=r.state;r.state='paused';r.command='Expansion paused; current routing held';this.emit('rollout','expansion.paused','Operator paused expansion','The current target is retained. Resume requires fresh health and stage evidence.','amber');this.refreshGate();
      }else if(action==='resume-rollout'){
        const r=this.rollout;if(r.state!=='paused')return this.snapshot();
        if(r.pausedFrom==='shifting'){r.shiftFrom=r.observed;r.shiftStartedAt=this.time;r.state='shifting';}else r.state='observing';
        r.command='Resumed; re-evaluating current gate';this.emit('rollout','expansion.resumed','Rollout observation resumed','The next advancement remains gated by current evidence.','blue');this.refreshGate();
      }else if(action==='inject-regression'){
        const r=this.rollout;if(r.observed===0)return {ok:false,reason:'No Green traffic is currently exposed.',...this.snapshot()};
        r.regression={type:value||'checkout-errors',startedAt:this.time};this.emit('rollout','regression.injected','Candidate regression introduced','Green errors and latency begin rising; automatic policy evaluation follows the observations.','amber');
        this.series[this.series.length-1].marker={type:'regression',label:'Regression injected'};
      }else if(action==='rollback'){
        const r=this.rollout;if(r.state==='recovering'||r.state==='recovered')return this.snapshot();
        r.state='recovering';r.shiftFrom=r.observed;r.desired=0;r.recoveryStartedAt=this.time;r.command='Recovery accepted; stop assignments and drain work';r.recoverySteps=[];
        this.emit('rollout','recovery.accepted','Restore Blue traffic','Stop new Green assignments, drain owned work and observe recovery. Database history is preserved.','amber');
        this.series[this.series.length-1].marker={type:'recovery',label:'Recovery started'};this.refreshGate();
      }else if(action==='reset-rollout'){
        this.rollout=this.newRollout();this.metrics=this.calculateRolloutMetrics();this.series=[];this.series.push(this.seriesPoint(this.time));this.emit('rollout','demo.reset','Rollout scenario restarted','The 10% canary begins a new simulated observation sequence.','blue');
      }else if(action==='reset'){
        const fresh=new BranchlineSimulation();Object.assign(this,fresh);
      }else if(action==='dismiss-fault'){
        this.preview.manualFault=null;this.refreshPreview();this.refreshGraph();
      }else throw new Error('Unknown simulation command: '+action);
      return this.snapshot();
    }

    snapshot() {
      return clone({time:this.time,paused:this.paused,preview:{...this.preview,history:this.history,dataset:'staging-41',environment:'PR-148',assertionCount:scenarios.reduce((n,s)=>n+s.assertions,0),mockCount:0,fidelity:[{kind:'Real application',count:3},{kind:'Real provider',count:5},{kind:'Provider sandbox',count:1},{kind:'Stateful emulator',count:1},{kind:'Real browser',count:1},{kind:'Canned mock',count:0}],scope:'Payment settlement excluded'},rollout:{...this.rollout,metrics:this.metrics,series:this.series},nodes:this.nodes,edges:this.edges,traces:this.traces,events:this.events});
    }
  }

  root.BranchlineSimulation=BranchlineSimulation;
  if(typeof module!=='undefined'&&module.exports)module.exports=BranchlineSimulation;
})(typeof window!=='undefined'?window:globalThis);
