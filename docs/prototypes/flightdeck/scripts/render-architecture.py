#!/usr/bin/env python3
"""Deterministic architecture figures. Graphviz is the only renderer."""
from pathlib import Path
import json, re, subprocess, zipfile

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'dist' / 'architecture'
OUT.mkdir(parents=True, exist_ok=True)
FIGURES = []

def figure(slug, title, subtitle, body, decisions, scope):
    dot = '''digraph architecture {
      graph [rankdir=TB, bgcolor="#0e1922", pad="0.45", nodesep="0.38", ranksep="0.65", splines=polyline, fontname="DejaVu Sans", fontsize=18, fontcolor="#edf5f8", labelloc=t, labeljust=l];
      node [shape=box, style="rounded,filled", fillcolor="#182a36", color="#3a5363", fontcolor="#eaf2f7", fontname="DejaVu Sans", fontsize=11, margin="0.17,0.12", penwidth=1.2];
      edge [color="#668296", fontcolor="#adc0ce", fontname="DejaVu Sans", fontsize=9, arrowsize=0.65, penwidth=1.2];
    ''' + f'\nlabel={json.dumps(title + chr(10) + subtitle, ensure_ascii=False)};\n' + body + '\n}'
    (OUT / f'{slug}.dot').write_text(dot)
    for fmt in ['svg', 'png']:
        subprocess.run(['dot', f'-T{fmt}', '-Gdpi=72' if fmt == 'svg' else '-Gdpi=150', str(OUT / f'{slug}.dot'), '-o', str(OUT / f'{slug}.{fmt}')], check=True)
    FIGURES.append(dict(id=slug, title=title, subtitle=subtitle, decisions=decisions, scope=scope))

figure('01-platform', '01  /  The full platform', 'A customer-owned Cloudflare account · proposed architecture', '''
  subgraph cluster_experiences {
    label="EXPERIENCES"; fontsize=10; fontcolor="#89a3b5"; color="#29404f"; style=rounded;
    candidate [label="Candidate hub\nApplications · availability · actions"];
    staff [label="Hiring workspace\nRecruiter · coordinator · manager"];
    room [label="Interview workspace\nInterviewer · candidate · reviewer"];
    {rank=same; candidate; staff; room;}
  }
  subgraph cluster_account {
    label="CUSTOMER CLOUDFLARE ACCOUNT"; fontsize=10; fontcolor="#89a3b5"; color="#355164"; style=rounded;
  auth [label="Access + application authorization\nCandidate audience / staff audience", fillcolor="#193c34", color="#68bd9e"];
  edgeapi [label="Edge Worker + MCP\nEffect Schema · Actor · TenantPolicy"];
    core [label="Recruiting domain Workers\nEffect services + DO aggregates",fillcolor="#213951",color="#739bd1"];
    durable [label="Workflows + connector Workers\nDurable operations · provider receipts"];
    views [label="D1 projections + R2 evidence\nSearchable views · restricted documents"];
    events [label="Outbox + Queues + RoomDO\nDeduplicated projections · replay cursors"];
    {rank=same; core; durable;}
    {rank=same; views; events;}
    core -> durable [label="operation intent"];
    core -> events [label="committed events"];
    events -> views [label="project + retain"];
    durable -> core [label="receipts"];
  }
  ecosystem [label="People · Atlas\nDirectory · catalog + ownership\nVerify · Flightdeck\nEvidence · delivery authority",fillcolor="#292c47",color="#aaa2db"];
  providers [label="External integrations\nCalendar · email · e-sign · HRIS",fillcolor="#352c21",color="#bfa16e"];
  candidate -> auth; staff -> auth; room -> auth;
  auth -> edgeapi; edgeapi -> core;
  events -> ecosystem [style=invis];
  durable -> providers [label="scoped credentials"];
  ecosystem -> core [label="versioned contracts",style=dashed,constraint=false];
  views -> ecosystem [label="system metadata only",style=dashed];
  {rank=same; ecosystem; providers;}
''', ['Hire owns recruiting; People owns the employee directory and groups; Atlas owns catalog context; Verify owns verification evidence; Flightdeck owns the full delivery lifecycle.', 'Candidate identities remain recruiting records, separate from the People employee directory. Candidate and staff authorization policies differ; calendar grants are separate from sign-in.', 'Customer-owned data, credentials, state and runtime remain inside the installation boundary. Delivery backends shown here are proposed; the sites are working UI prototypes.'], 'Trust boundaries and product responsibilities')

figure('02-workers', '02  /  Workers and their state', 'Logical service ownership · bundle boundaries can evolve independently', '''
  edgeapi [label="apps-edge\nCandidate + staff BFF\nSchema / authorization / request scope",fillcolor="#193c34",color="#68bd9e"];
  talent [label="talent-core\nCandidateDO · ApplicationDO\nRequisitionDO · HeadcountSeatDO\nOfferDO · OnboardingCaseDO"];
  scheduling [label="scheduling-core\nPersonScheduleDO · BookingDO\nInterviewLoopDO"];
  interviews [label="interview-core\nSessionDO · ScorecardDO\nAssessmentAttemptDO"];
  {rank=same; talent; scheduling; interviews;}
  flows [label="process-worker\nBooking · approvals · offers\nOnboarding · retention Workflows",fillcolor="#213951",color="#739bd1"];
  connectors [label="integration-worker\nConnectionDO · ConnectorOperationDO\nProvider OAuth + reconciliation"];
  realtime [label="realtime-agent-worker\nRoomDO · HTTP MCP\nCandidate-safe / staff event schemas"];
  {rank=same; flows; connectors; realtime;}
  projections [label="projection-worker\nD1 views · audit sink\nDeduplication + gap repair"];
  runtime [label="Optional assessment runner\nSandbox / Containers\nUntrusted code isolation",fillcolor="#352c21",color="#bfa16e"];
  edgeapi -> talent; edgeapi -> scheduling; edgeapi -> interviews;
  talent -> scheduling [label="application + plan",constraint=false];
  scheduling -> interviews [label="confirmed session",constraint=false];
  scheduling -> flows [label="durable intent"];
  flows -> connectors [label="operation IDs",constraint=false];
  talent -> realtime [label="outbox events"];
  interviews -> realtime [label="published changes"];
  realtime -> projections [label="queue consumers",style=dashed];
  interviews -> runtime [label="scoped attempts"];
  connectors -> scheduling [label="known / unknown outcomes",constraint=false];
  {rank=same; projections; runtime;}
''', ['Eight initial Worker bundles host logical services; a Durable Object class is not a separate Worker deployment.', 'DO SQLite owns aggregate decisions. D1 is a rebuildable read projection, never a second authority for booking or hiring.', 'Optional native execution is isolated from recruiting credentials and signing keys.'], 'Worker inventory and consistency boundaries')

figure('03-candidate', '03  /  One person, multiple applications', 'Availability is shared; evaluation and decisions stay application-scoped', '''
  identity [label="CandidateDO\nVerified identity · profile · consent",fillcolor="#193c34",color="#68bd9e"];
  schedule [label="PersonScheduleDO\nAvailability windows + timezone\nReservations across every application",fillcolor="#213951",color="#739bd1"];
  appa [label="ApplicationDO · role A\nStage · actions · access · decision"];
  appb [label="ApplicationDO · role B\nStage · actions · access · decision"];
  {rank=same; appa; appb;}
  loopa [label="InterviewLoopDO · A\nPlan version + panel rules"];
  loopb [label="InterviewLoopDO · B\nPlan version + panel rules"];
  booking [label="BookingDO\nCoordinate participant reservations"];
  pool [label="Interviewer pool policy\nQualifications · capacity · shadowing"];
  session [label="SessionDO\nConfirmed time + permitted participants"];
  cards [label="ScorecardDO\nIndependent restricted submissions"];
  safe [label="Candidate-safe projection\nPublished stage · tasks · schedule",fillcolor="#193c34",color="#68bd9e"];
  identity -> appa; identity -> appb;
  identity -> schedule [label="schedule reference"];
  appa -> loopa; appb -> loopb;
  loopa -> booking; loopb -> booking;
  schedule -> booking [label="holds / reservations"];
  pool -> booking [label="eligible participants"];
  booking -> session; session -> cards;
  appa -> safe [style=dashed,label="explicit publication"];
  appb -> safe [style=dashed];
  cards -> safe [style=dashed,label="approved summary only"];
  {rank=same; cards; safe;}
''', ['PersonScheduleDO owns availability and reservations. CandidateDO stores its reference, not a second copy of availability.', 'Withdrawing from role A changes only application A. Role B, identity and shared availability remain intact.', 'A shadow interviewer can observe only the sessions and artifacts explicitly granted to that role.'], 'Candidate identity and application isolation')

figure('04-booking', '04  /  Booking without blind retries', 'A durable saga across participant DOs and an external calendar', '''
  proposal [label="Proposal selected\nApplication / plan / availability versions"];
  holds [label="Acquire ordered tentative holds\nExpiring; release partial acquisition"];
  prepare [label="Prepare every participant\nDurable pending reservation receipts"];
  intent [label="BookingDO records mutation intent\nOperation ID + provider idempotency key",fillcolor="#213951",color="#739bd1"];
  provider [label="Calendar connector\nCreate event / collect receipt"];
  known [label="Known provider event\nReceipt and participant versions valid",fillcolor="#193c34",color="#68bd9e"];
  unknown [label="Outcome unknown\nKeep pending reservations blocked",fillcolor="#352c21",color="#bfa16e"];
  decision [label="BookingDO durable commit decision\nIdempotent participant finalization"];
  reconcile [label="Reconcile by operation identity\nQuery provider; no blind recreate"];
  confirmed [label="All receipts observed\nPublish confirmed session",fillcolor="#193c34",color="#68bd9e"];
  compensate [label="Abort / compensate\nRelease only after known safe outcome"];
  proposal -> holds -> prepare -> intent -> provider;
  provider -> known; provider -> unknown;
  {rank=same; known; unknown;}
  known -> decision -> confirmed;
  unknown -> reconcile;
  reconcile -> decision [label="event found"];
  reconcile -> compensate [label="absence / cancellation proven"];
  prepare -> compensate [label="prepare failed before effect",style=dashed];
  {rank=same; confirmed; compensate;}
''', ['Normal holds can expire before a provider mutation. Once the outcome may be externally visible, durable pending reservations prevent unsafe reuse.', 'There is no atomic transaction across person DOs and calendars. BookingDO records the decision and each participant finalizes idempotently.', 'A failed cancellation cannot undo invitations already sent. Surface the actual provider state and an operational repair path.'], 'Scheduling safety and recovery')

figure('05-hiring', '05  /  From intake to employment', 'Version-bound approvals and a single authority for headcount', '''
  intake [label="Hiring intake\nGrowth / backfill / role requirements"];
  req [label="RequisitionDO\nRole + location + compensation version"];
  vp [label="Manager / VP review\nCurrent role revision"];
  finance [label="Finance + headcount review\nBudget allocation + approved seat"];
  open [label="Approved requisition\nBoth approval branches current",fillcolor="#193c34",color="#68bd9e"];
  applications [label="ApplicationDOs\nSourcing · screening · interviews"];
  evidence [label="Restricted scorecards + debrief\nAuthorized human hiring decision"];
  offer [label="OfferDO\nTerms version + acceptance operation"];
  seat [label="HeadcountSeatDO\nReserve / consume / release\nExplicit decision and recovery receipts",fillcolor="#213951",color="#739bd1"];
  sign [label="E-sign / candidate response\nVerified callback + current offer version"];
  onboard [label="OnboardingCaseDO + Workflow\nHRIS · tasks · provisioning receipts"];
  intake -> req; req -> vp; req -> finance;
  {rank=same; vp; finance;}
  vp -> open; finance -> open;
  open -> applications -> evidence -> offer;
  offer -> seat [label="reserve before issue"];
  offer -> sign [label="approved terms"];
  {rank=same; seat; sign;}
  sign -> seat [label="accepted intent",constraint=false];
  seat -> onboard [label="consumption receipt"];
  sign -> onboard [label="verified acceptance"];
''', ['A material requisition or offer change invalidates the approvals that cover it.', 'One headcount seat cannot silently fund two accepted offers. Persist the acceptance operation and reconcile seat consumption before onboarding.', 'Interview evidence informs an authorized hiring decision; technical test execution alone never decides candidate suitability.'], 'Full replacement of recruiting lifecycle coordination')

figure('06-effect', '06  /  Effect inside the Cloudflare runtime', 'One domain program, explicit host adapters, durable state outside fibers', '''
  entry [label="HTTP / MCP / DO / Workflow / Queue invocation"];
  admission [label="Effect Schema + Actor + TenantPolicy\nDecode / authorize / idempotency / version check",fillcolor="#193c34",color="#68bd9e"];
  usecase [label="Typed domain operation\nSuccess | PolicyDenied | Conflict | OutcomeUnknown"];
  services [label="Context.Service ports\nCandidate · Application · Scheduling\nHiring · Assessment · Connector"];
  layers [label="Explicit Layer composition\nClock · policy · repositories · telemetry"];
  {rank=same; services; layers;}
  subgraph cluster_durable {
    label="DURABLE AUTHORITY"; fontsize=10; fontcolor="#89a3b5"; color="#446d60"; style=rounded;
    journal [label="DO SQLite journal\nState + command receipts + outbox",fillcolor="#193c34"];
    workflows [label="Cloudflare Workflows\nCheckpointed process + reconciliation",fillcolor="#193c34"];
    journal -> workflows [label="durable operation"];
  }
  providers [label="Provider adapters\nReceipt-aware retries / reconciliation"];
  telemetry [label="Redacted spans + typed outcomes\nSeparate metric and audit sinks"];
  entry -> admission -> usecase -> services;
  layers -> services [label="implement ports"];
  services -> journal; services -> providers; usecase -> telemetry;
  workflows -> providers;
  note [label="Request scope is temporary\nFibers / PubSub / finalizers are not recovery\nNo request identity in shared cached Layers",shape=note,fillcolor="#352c21",color="#bfa16e"];
  telemetry -> note [style=invis];
''', ['Pin an exact Effect 4 package set and isolate unstable HTTP/MCP APIs behind host adapters.', 'Effect supplies typed programs, dependency injection and request-local resource ownership. Workflows and DO journals own crash recovery.', 'Retry qualified reads and idempotent calls. An ambiguous external mutation produces OutcomeUnknown and enters reconciliation.'], 'Effect composition and durable execution')

figure('07-interviews', '07  /  Interviews and work samples', 'Candidate experience, execution integrity and human evaluation are separate', '''
  plan [label="Interview plan + rubric version\nCompetencies · tool policy · accommodations"];
  loop [label="InterviewLoopDO + SessionDO\nPanel · shadow grants · room access"];
  assessment [label="AssessmentAttemptDO\nAttempt / time budget / allowed tools"];
  {rank=same; loop; assessment;}
  live [label="Live interview room\nStructured guide + participant controls"];
  browser [label="Browser / Worker exercise\nBusiness task · roleplay · bounded code"];
  native [label="Optional Sandbox / Container\nIsolated native toolchain",fillcolor="#352c21",color="#bfa16e"];
  cards [label="ScorecardDO\nIndependent submission + amendments"];
  artifacts [label="Restricted R2 evidence\nArtifacts · receipts · permitted replay"];
  verify [label="Verify execution evidence\nDid the environment and checks work?",fillcolor="#292c47",color="#aaa2db"];
  debrief [label="Authorized review and debrief\nReasons + rubric references"];
  decision [label="Application decision\nExplicit candidate-facing publication",fillcolor="#193c34",color="#68bd9e"];
  plan -> loop; plan -> assessment;
  loop -> live -> cards;
  assessment -> browser; assessment -> native;
  browser -> artifacts; native -> artifacts;
  {rank=same; live; browser; native;}
  artifacts -> verify;
  cards -> debrief; artifacts -> debrief;
  verify -> debrief [style=dashed,label="execution validity only"];
  debrief -> decision;
''', ['Technical and nontechnical assessments share attempt, rubric, accommodation and evidence contracts.', 'Treat candidate code, files and text as untrusted input. Keep privileged credentials outside the execution sandbox.', 'Private scorecards and recordings do not enter candidate streams or general telemetry.'], 'Interview and assessment boundaries')

figure('08-events', '08  /  Realtime, MCP and observability', 'One committed event, different audiences and retention policies', '''
  clients [label="UI or MCP command\nAuthorized actor + operation ID"];
  aggregate [label="DO transaction\nState + dedup receipt + durable outbox",fillcolor="#213951",color="#739bd1"];
  queue [label="Queues + replayable journal\nAt least once / consumer deduplication"];
  projection [label="D1 projections\nRole-filtered views + watermarks"];
  rooms [label="RoomDO streams\nAudience-specific schema + cursor"];
  audit [label="Restricted retained audit\nR2 + searchable index"];
  {rank=same; projection; rooms; audit;}
  candidate [label="Candidate stream\nOwn published actions and schedule",fillcolor="#193c34",color="#68bd9e"];
  staff [label="Staff stream\nAuthorized tasks and diagnostics"];
  signals [label="Minimized operational events\nNo resumes / notes / salary / identity"];
  traces [label="Workers OTLP export\nLogs + traces only"];
  metrics [label="Separate metrics adapter\nWindow / cohort / freshness / counts"];
  gate [label="Verify + rollout gates\nPass / fail / inconclusive",fillcolor="#292c47",color="#aaa2db"];
  clients -> aggregate -> queue;
  queue -> projection; queue -> rooms; queue -> audit;
  rooms -> candidate; rooms -> staff;
  queue -> signals [label="classified events"];
  signals -> traces; signals -> metrics;
  {rank=same; traces; metrics;}
  metrics -> gate;
  staff -> clients [style=dashed,label="operation follow-up",constraint=false];
''', ['Broadcast after commit, resume by cursor and reauthorize on reconnect. A disconnected UI never cancels durable work.', 'Candidate and staff payloads are separate schemas. Authorization is enforced before the payload is serialized.', 'Managed Workers OTLP exports logs and traces. Rollout metrics need a separately qualified source with freshness and completeness checks.'], 'Realtime events and trustworthy operational signals')

figure('09-delivery', '09  /  ADLC to an observed release', 'People identifies teams; Atlas catalogs systems; Flightdeck owns delivery; Verify supplies evidence', '''
  intent [label="ADLC intent + acceptance contract\nRequirement revision / authorized scope"];
  people [label="People\nEmployee directory + groups\nCanonical identity / membership",fillcolor="#292c47",color="#aaa2db"];
  atlas [label="Atlas catalog\nSystem blueprint + accountable owners\nDependencies + SystemSpec reference",fillcolor="#292c47",color="#aaa2db"];
  flightdeck [label="Flightdeck delivery authority\nSystemSpec compiler + native plans\nState / reconciliation / environments",fillcolor="#193c34",color="#68bd9e"];
  artifacts [label="Flightdeck release artifacts\nArtifactDO + immutable R2 objects\nDigests / provenance / policy / schemas"];
  safe [label="Safe dataset baseline\nSynthetic identities + preserved shape\nPolicy / schema / transformation digest"];
  preview [label="Full-system preview\nNamed Workers · isolated DO / D1 / R2\nDedicated queues + provider sandboxes"];
  verify [label="Verify\nRunDO · AttemptDO · Evidence index\nContract + fault + journey + load checks",fillcolor="#292c47",color="#aaa2db"];
  gate [label="Bound evidence verdict\nManifest / data / tests / policy / freshness"];
  rollout [label="Flightdeck observed rollout\nReleaseDO + OperationDO\nCohort affinity / compatibility / metrics"];
  recovery [label="Flightdeck state-aware recovery\nHold / revert traffic / reconcile effects\nCompensation + new evidence",fillcolor="#352c21",color="#bfa16e"];
  {rank=same; intent; people;}
  intent -> atlas -> flightdeck;
  people -> atlas [label="owner identity references"];
  flightdeck -> artifacts [label="build + register"];
  artifacts -> preview [label="pinned composition"];
  flightdeck -> preview [label="plan + reconcile"];
  safe -> preview;
  preview -> verify; intent -> verify [style=dashed];
  verify -> gate -> rollout;
  gate -> flightdeck [label="evidence for admission",constraint=false];
  rollout -> recovery [label="guardrail breach / unknown"];
  rollout -> atlas [label="observed system + drift",style=dashed,constraint=false];
  recovery -> verify [label="recovery verification",style=dashed,constraint=false];
''', ['Flightdeck owns release artifacts, compilation, plans, apply/reconciliation, state, drift, rollouts and recovery. Atlas supplies catalog context; Verify supplies evidence, not deployment authority.', 'Evidence binds actual composition, artifact digests, dataset generation and policy. Material changes invalidate eligibility; a UI link or green chart is not an admission receipt.', 'A coherent cohort follows one release across Workers and async messages. Traffic rollback does not automatically reverse durable data or external effects.', 'People, Atlas, Verify and Flightdeck can themselves be cataloged, previewed and released as systems. Bootstrap recovery remains independently accessible. These are planned backend contracts.'], 'System previews, release gates and recovery')

figure('10-adapters', '10  /  Native delivery and migration bridges', 'Planned full replacement: Flightdeck compiler, planner, state and reconciliation', '''
  spec [label="Typed SystemSpec\nComponents + desired resources\nEffect Schema / versioned inputs",fillcolor="#213951",color="#739bd1"];
  compiler [label="Flightdeck compiler\nDesired-state IR + dependency graph\nReplaces the cdk8s frontend role"];
  rust [label="Optional Rust compute kernels\nCanonical hashes / graph validation\nStreaming data + artifact transforms"];
  artifacts [label="ArtifactDO + R2\nImmutable release objects + provenance\nCompiler / inputs / schema digests"];
  plan [label="PlanDO\nRefresh + diff + policy\nExact approval / expected state versions",fillcolor="#193c34",color="#68bd9e"];
  state [label="StateDomainDO\nNative state / lineage / ownership\nLocks / fencing / drift / handover",fillcolor="#193c34",color="#68bd9e"];
  orchestrator [label="Effect services + Workflows\nScoped runtime / typed failures\nDurable checkpoints + provider budgets"];
  operation [label="OperationDO\nIntent / steps / receipts / unknown\nReconcile before retry or takeover",fillcolor="#193c34",color="#68bd9e"];
  native [label="Flightdeck native reconcilers\nCloudflare / Kubernetes / AWS / Vercel\nQualified resource + field semantics"];
  bridges [label="Migration + interoperability bridges\nTerraform / OpenTofu / cdk8s / CDK\nAlchemy / Helm / Pulumi / Wrangler\nLegacy owner until explicit transfer",fillcolor="#352c21",color="#bfa16e"];
  go [label="Go executor + observers\nPrivate APIs / SDKs / pinned CLI jobs\nCredential broker / durable recovery spool"];
  api [label="Provider APIs + declared controllers\nResources / readiness / traffic / effects\nOne declared writer per resource or field"];
  {rank=same; compiler; rust;}
  {rank=same; plan; state;}
  {rank=same; native; bridges;}
  spec -> compiler -> artifacts -> plan;
  compiler -> rust [label="bounded pure work",style=dashed,constraint=false];
  rust -> artifacts [label="verified output",style=dashed];
  state -> plan [label="observed versions",constraint=false];
  plan -> orchestrator [label="approved digest"];
  orchestrator -> operation [label="persist intent"];
  operation -> native [label="native authority"];
  operation -> bridges [label="bridge authority only"];
  native -> api [label="direct provider API"];
  native -> go [label="private / native jobs"];
  bridges -> go [label="engine + original state"];
  bridges -> artifacts [label="admitted bridge output",style=dashed,constraint=false];
  go -> api [label="scoped mutation + observe"];
  api -> operation [label="known / unknown receipts",style=dashed,constraint=false];
  operation -> state [label="commit or quarantine",style=dashed,constraint=false];
''', ['Flightdeck is the intended replacement for Atlantis coordination, Terraform-style planning/state/reconciliation, and the cdk8s compiler frontend. Qualified native domains require no legacy engine.', 'Existing tools are migration or interoperability bridges. Preserve their locks and state until resources are observed, imported and explicitly transferred; never run competing writers.', 'Approval binds exact artifacts, inputs, dependency receipts, observed-state versions and policy. Unknown provider outcomes quarantine the state domain until reconciliation; lease expiry alone is insufficient.', 'Effect supplies typed services and retries; Workflows and DO journals supply durability. Go handles native/private execution; Rust kernels provide bounded computation, not a second state authority.', 'This diagram specifies a planned backend. The working site is an interactive local prototype, not a deployed compiler or universal provider engine.'], 'Native delivery authority and explicit migration boundaries')

figure('11-flight-plan', '11  /  Flight plans and their executions', 'Immutable definitions · versioned attempts · one authority for each decision', '''
  spec [label="SystemSpec + source revisions\nComponents / topology / dependencies\nPinned builds and environment inputs",fillcolor="#213951",color="#739bd1"];
  definition [label="FlightPlanDO\nImmutable plan revision + typed DAG\nLegs / clearance policies / recovery"];
  run [label="FlightRunDO\nPinned plan + run graph + attempts\nClearance evaluation and consumption\nCommitted decisions + outbox",fillcolor="#193c34",color="#68bd9e"];
  evidence [label="Verify + Dataflare + metric adapters\nExact composition / cohort / windows\nPass / fail / inconclusive",fillcolor="#292c47",color="#aaa2db"];
  artifacts [label="ArtifactDO + R2\nImmutable release manifest\nActual bytes / digests / provenance"];
  workflow [label="Workflows + Effect services\nDurable waits and execution steps\nTyped commands recheck DO authority",fillcolor="#213951",color="#739bd1"];
  operation [label="OperationDO + StateDomainDO\nIntent / receipt / fencing / ownership\nUnknown outcome requires reconcile"];
  adapter [label="Qualified execution path\nNative reconciler or declared bridge\nProvider API / isolated Go executor"];
  event [label="Queues / D1 projections / RoomDO\nCursor replay + authorized views\nMobile / tablet / diagnostics / MCP"];
  spec -> definition [label="validate + publish"];
  definition -> run [label="pin revision"];
  artifacts -> run [label="exact release inputs"];
  evidence -> run [label="bound evidence"];
  {rank=same; artifacts; run; evidence;}
  run -> workflow [label="recorded leg intent"];
  run -> event [label="after commit"];
  workflow -> operation [label="versioned command"];
  operation -> adapter [label="intent before mutation / observed receipt",dir=both];
  operation -> run [label="attempt outcome",style=dashed,constraint=false];
  event -> run [label="UI / MCP commands\nre-authorized",style=dashed,constraint=false];
''', ['A plan revision is immutable; a run pins it; each retry has a new attempt. Historical failures remain visible and cannot silently supply successful downstream inputs.', 'Clearance is attached to the destination leg and names its predecessors. FlightRunDO owns consumption and the next leg intent in one local transaction; cross-object resource acquisition remains a durable protocol.', 'Verify and Dataflare supply evidence. Flightdeck owns delivery decisions and resource authority. D1 and the realtime UI are projections, not approval authorities.', 'Effect supplies typed application services. Workflows and DO storage supply durability. These backend components are proposed; the browser prototype uses synthetic local data.'], 'Flight plan, run, leg attempt and delivery authority')

figure('12-clearance', '12  /  Clearance is a bound decision', 'Evidence passes first · authorization is fresh · a receipt starts only one attempt', '''
  inputs [label="Frozen transition binding\nPlan / run / predecessor attempts\nArtifacts / target / config / data\nState epochs / policy / evidence",fillcolor="#213951",color="#739bd1"];
  evaluate [label="Evaluate mandatory policy\nFreshness / coverage / sample counts\nRisk class + reviewer requirements"];
  blocked [label="Blocked or held\nFail / inconclusive / unknown\nReason + new evaluation required",fillcolor="#442c2f",color="#d88f90"];
  automatic [label="Auto-eligible\nPolicy actor grants\nOnly complete eligible evidence",fillcolor="#193c34",color="#68bd9e"];
  human [label="Human review required\nCurrent role / quorum / no self-review\nGrant or reject; manual / hybrid"];
  receipt [label="ClearanceReceipt\nExact binding + granting actor(s)\nExpiry + one consumption key",fillcolor="#193c34",color="#68bd9e"];
  check [label="Revalidate + consume in FlightRunDO\nExpected version + unchanged binding\nRecord leg intent atomically",fillcolor="#193c34",color="#68bd9e"];
  invalid [label="Expired / revoked / superseded\nNew attempt, state or material input\nCannot reuse old approval",fillcolor="#352c21",color="#bfa16e"];
  execute [label="Next leg attempt\nAcquire fenced state permissions\nPersist operation before provider I/O"];
  inputs -> evaluate;
  evaluate -> blocked [label="not eligible"];
  evaluate -> automatic [label="auto / low-risk hybrid"];
  evaluate -> human [label="manual / high-risk hybrid"];
  {rank=same; blocked; automatic; human;}
  automatic -> receipt; human -> receipt [label="required reviews satisfied"];
  receipt -> check [label="start command"];
  receipt -> invalid [label="expiry / material change",style=dashed];
  check -> invalid [label="stale or revoked",style=dashed,constraint=false];
  check -> execute [label="one recorded operation ID"];
  invalid -> evaluate [label="collect + review again",style=dashed,constraint=false];
''', ['Modes are auto, manual and hybrid. Human approval cannot convert a mandatory failed or unknown check into a pass; a policy exception is a distinct authorized process.', 'A grant binds predecessor attempts, actual artifact identities, target/config/data generation, state epochs, policy and complete evidence windows. Retry or material change invalidates it.', 'Consumption and next-leg intent share the run authority. State-domain locks and provider mutations are separate durable steps, not a fictitious distributed transaction.', 'Workflow events are wakeups only. Re-read and revalidate authoritative clearance before progressing; a timeout never means approval or successful evidence.'], 'Exact proof, review and single-use transition authorization')

figure('13-regional-recovery', '13  /  Regional rollout and recovery', 'A region restores its own checkpoint · publication waits for every required target', '''
  release [label="Qualified release manifest\nOne artifact set + compatibility contract\nStaging evidence + production clearance",fillcolor="#213951",color="#739bd1"];
  subgraph cluster_eu {
    label="EU TARGET"; fontsize=10; fontcolor="#89a3b5"; color="#29404f"; style=rounded;
    eu [label="Prod-EU leg\nBaseline EU-r41 → candidate r42\nObserve actual traffic + data health"];
    eucheck [label="EU qualification receipt\nCanary / soak / journeys / metrics\nComplete windows + eligible evidence",fillcolor="#193c34",color="#68bd9e"];
    eu -> eucheck;
  }
  subgraph cluster_na {
    label="NA TARGET"; fontsize=10; fontcolor="#89a3b5"; color="#29404f"; style=rounded;
    na [label="Prod-NA leg\nBaseline NA-r40 → candidate r42\nSeparate checkpoint + cohort"];
    nahealth [label="NA guardrail result\nPass / fail / inconclusive / error\nKnown breach blocks promotion"];
    na -> nahealth;
  }
  recover [label="Explicit NA recovery\nRevert traffic to NA-r40\nReconcile data and external effects",fillcolor="#442c2f",color="#d88f90"];
  verify [label="Recovery observation\nActual stable traffic + compatible state\nJourneys / backlog / remaining effects",fillcolor="#352c21",color="#bfa16e"];
  publish [label="Publish leg + clearance\nRequires all original release targets\nReconcile registry outcomes first"];
  hold [label="Release held / rolled back\nOriginal failure retained\nEU-r42 stays unless fleet action chosen",fillcolor="#352c21",color="#bfa16e"];
  external [label="External package receipt\nMay be irreversible\nCorrection is a new explicit action"];
  release -> eu;
  eucheck -> na [label="clearance to NA"];
  nahealth -> publish [label="pass + all targets qualified"];
  eucheck -> publish [label="required predecessor",style=dashed,constraint=false];
  nahealth -> recover [label="known breach + recovery policy"];
  nahealth -> hold [label="inconclusive / unknown: hold",style=dashed];
  recover -> verify -> hold;
  publish -> external;
  {rank=same; recover; publish;}
  {rank=same; verify; external;}
''', ['EU and NA retain independent baselines. An NA failure restores NA-r40; it does not move NA into the EU leg or automatically undo accepted EU-r42.', 'An inconclusive or unknown outcome holds the release. Provider ambiguity must be reconciled before retry, compensation or another writer takes over.', 'Recovery must itself be observed. Code or traffic reversion does not undo database writes, migrations, messages or other external effects.', 'Publishing requires every declared release target. Already published immutable versions may require a corrective release or deprecation, not rollback. Regional target labels do not promise physical Worker execution locality.'], 'Observed rollout, held publication and scoped recovery')

(OUT / 'manifest.json').write_text(json.dumps(FIGURES, indent=2) + '\n')
print(f'Rendered {len(FIGURES)} architecture figures as SVG and PNG.')

# Keep the downloadable proposal and its relative image links in the same build.
proposal_path = OUT / 'hiring-platform-proposal.md'
if not proposal_path.exists():
    # An extracted download retains the exact published proposal beside its figures.
    proposal_path.write_text((ROOT / 'architecture' / 'hiring-platform-proposal.md').read_text())
proposal = proposal_path.read_text()
root_proposal = re.sub(r'(\]\()\./(?=\d{2}-|flightdeck-flight-plans\.md)', r'\1./architecture/', proposal)
flight_source = ROOT / 'docs' / 'flightdeck-flight-plans.md'
if not flight_source.exists():
    flight_source = ROOT / 'architecture' / 'flightdeck-flight-plans.md'
flight_proposal = re.sub(r'(\]\()\.\./dist/architecture/', r'\1./', flight_source.read_text())
(OUT / 'flightdeck-flight-plans.md').write_text(flight_proposal)
root_flight_proposal = re.sub(r'(\]\()\./(?=\d{2}-)', r'\1./architecture/', flight_proposal)
readme = '''Hiring platform and Flightdeck delivery architecture · December 6, 2026

Open hiring_platform_full_architecture_2026-12-06.md for the complete proposal.
Its image links point to architecture/. The exact published Markdown is also
included at architecture/hiring-platform-proposal.md with sibling image links.

Open flightdeck-flight-plans.md for flight plans, legs, clearance and recovery.
architecture/ contains all thirteen SVG, PNG and Graphviz DOT figures and manifest.json.
source/render-architecture.py regenerates the figures and this archive with Python
and Graphviz. From an extracted bundle, run python source/render-architecture.py;
the regenerated publication assets are written to dist/architecture/.

Flightdeck's compiler, planner, native state/reconciliation and provider mutation
services are proposed backend work. The sites are interactive local UI prototypes.
Existing engines are explicit migration/interoperability bridges until transfer.
'''

def archive_entry(archive, name, data):
    info = zipfile.ZipInfo(name, date_time=(2026, 12, 6, 0, 0, 0))
    info.compress_type = zipfile.ZIP_DEFLATED
    info.external_attr = 0o644 << 16
    archive.writestr(info, data)

with zipfile.ZipFile(OUT / 'hiring-platform-diagrams.zip', 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
    archive_entry(archive, 'hiring_platform_full_architecture_2026-12-06.md', root_proposal.encode())
    archive_entry(archive, 'flightdeck-flight-plans.md', root_flight_proposal.encode())
    for path in sorted(OUT.iterdir()):
        if path.suffix in {'.dot', '.png', '.svg'} or path.name in {'manifest.json', 'hiring-platform-proposal.md', 'flightdeck-flight-plans.md'}:
            archive_entry(archive, 'architecture/' + path.name, path.read_bytes())
    archive_entry(archive, 'source/render-architecture.py', Path(__file__).read_bytes())
    archive_entry(archive, 'README.txt', readme.encode())
print('Rebuilt proposal/diagram ZIP with validated relative layout.')
