import {CLEARANCE_ENVIRONMENTS, CLEARANCE_OPERATIONS, CLEARANCE_REQUIREMENTS, CLEARANCE_SCENARIOS, CLEARANCE_REVIEWERS, CLEARANCE_STATUS, createClearanceDemo, advanceClearanceDemo, clearanceProjection, clearanceActions} from './clearance-demo.mjs';

const root = document.getElementById('clearances-app');
const query = new URLSearchParams(location.search);
const valid = (items, value, fallback) => items.some(item => item.id === value) ? value : fallback;
let state = createClearanceDemo({
  environment: valid(CLEARANCE_ENVIRONMENTS, query.get('environment'), 'staging'),
  operationId: valid(CLEARANCE_OPERATIONS, query.get('operation'), 'flight-leg'),
  requirementId: valid(CLEARANCE_REQUIREMENTS, query.get('requirement'), 'cloudflare-deploy'),
  scenario: valid(CLEARANCE_SCENARIOS, query.get('scenario'), 'manual'),
});
let reviewerId = 'alex';
const esc = value => String(value ?? '').replace(/[&<>"']/g, character => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]));
const icon = name => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${({
  lock:'<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3"/>',
  shield:'<path d="m12 3 8 3v6c0 4-4 7-8 9-4-2-8-5-8-9V6l8-3Z"/><path d="m8 12 3 3 5-6"/>',
  key:'<circle cx="8" cy="8" r="5"/><path d="m11.5 11.5 9 9M16 16l3-3M18.5 18.5l2-2"/>',
  route:'<circle cx="5" cy="5" r="2"/><circle cx="19" cy="19" r="2"/><path d="M7 5h10a4 4 0 0 1 0 8H7a3 3 0 0 0 0 6h10"/>',
  history:'<path d="M4 7a9 9 0 1 1-1 8M4 3v5h5M12 7v5l3 2"/>',
  check:'<path d="m5 12 4 4 10-10"/>',
  clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  info:'<circle cx="12" cy="12" r="9"/><path d="M12 10v7M12 6.5h.01"/>',
  users:'<circle cx="9" cy="7" r="3"/><path d="M3 21v-3a6 6 0 0 1 12 0v3M16 4a3 3 0 0 1 0 6M18 14a5 5 0 0 1 3 4v3"/>',
  bolt:'<path d="m13 2-9 12h7l-1 8 10-13h-7l1-7Z"/>',
  warning:'<path d="m12 3 10 18H2L12 3ZM12 9v5M12 17v.01"/>',
})[name] || ''}</svg>`;
const badge = (label, tone = '', primary = false) => `<span class="badge ${tone} ${primary ? 'clearance-badge' : ''}">${esc(label)}</span>`;
const fact = (label, value, code = false) => `<div><dt>${esc(label)}</dt><dd>${code ? `<code>${esc(value)}</code>` : esc(value)}</dd></div>`;
const appearance = () => `<select class="appearance-picker" data-theme-picker aria-label="Appearance">${['system','light','dark'].map(value => `<option value="${value}" ${document.documentElement.dataset.themePreference === value ? 'selected' : ''}>${value[0].toUpperCase()+value.slice(1)}</option>`).join('')}</select>`;
const operation = () => CLEARANCE_OPERATIONS.find(item => item.id === state.operationId);
const environment = () => CLEARANCE_ENVIRONMENTS.find(item => item.id === state.environment);
const requirement = () => CLEARANCE_REQUIREMENTS.find(item => item.id === state.requirementId);
const expiry = seconds => seconds === null ? '15 minutes after request' : seconds === 0 ? 'Expired' : `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2,'0')}s remaining`;

function targetPicker() {
  return `<section class="panel"><header class="panel-head"><h2>Clearance for</h2></header><div class="clearance-target-list">${CLEARANCE_OPERATIONS.map(item => `<button class="gate-target" data-operation="${item.id}" aria-pressed="${state.operationId === item.id}">${icon(item.icon)}<span><strong>${item.label}</strong><small>${item.detail}</small></span></button>`).join('')}</div></section>
  <section class="panel clearance-aside-note"><strong>One approval record, two paths.</strong><p>Automatic policy and eligible human reviews both produce a decision in OpenApproval.</p><p>Runway binds that decision to the operation and checks current admission requirements before a single use.</p></section>`;
}

function authorityRows() {
  const projection = clearanceProjection(state);
  const mismatched = projection.reviewedSubject !== null && projection.subject !== projection.reviewedSubject;
  const approval = state.status === 'revoked' ? {label:'Revoked',tone:'red',row:'fail'} : state.status === 'expired' ? {label:'Expired',tone:'amber',row:'pending'} : state.status === 'stale' ? {label:'Historical decision',tone:'amber',row:'pending'} : state.status === 'cancelled' ? {label:'Cancelled',tone:'',row:''} : state.status === 'unavailable' ? {label:'Unavailable',tone:'amber',row:'pending'} : state.decision?.outcome === 'approved' ? {label:'Approved · demo',tone:'blue',row:'pass'} : state.decision?.outcome === 'denied' ? {label:'Denied',tone:'red',row:'fail'} : {label:state.status === 'draft' ? 'Not requested' : `${state.reviews.length}/2 reviewed`,tone:state.status === 'draft' ? '' : 'amber',row:state.status === 'draft' ? '' : 'pending'};
  const rows = [
    {title:'Exact operation',detail:mismatched ? 'Current target, policy or evidence differs from the reviewed subject.' : 'Manifest, environment profile, ownership epoch and action are pinned in the sample request.',label:mismatched ? 'Changed' : 'Pinned · demo',tone:mismatched ? 'amber' : 'blue',row:mismatched ? 'pending' : 'pass',icon:'route'},
    {title:'Verify evidence',detail:state.verify === 'pass' ? 'Sample artifact, consumer and recovery checks match the selected subject.' : 'The sample consumer check failed. Review approval cannot satisfy this check.',label:state.verify === 'pass' ? 'Passed · demo' : 'Failed',tone:state.verify === 'pass' ? 'blue' : 'red',row:state.verify === 'pass' ? 'pass' : 'fail',icon:state.verify === 'pass' ? 'check' : 'warning'},
    {title:'OpenApproval decision',detail:state.reviewMode === 'automatic' ? 'A policy evaluation records its version, evidence and reason.' : 'Two distinct eligible reviewers; the requester cannot approve its own request.',...approval,icon:state.reviewMode === 'automatic' ? 'bolt' : 'users'},
    {title:'Runway admission',detail:state.authorization === 'deny' ? 'The current Gatekeeper policy denies the dispatch actor.' : state.status === 'consumed' ? 'This simulated clearance has already been consumed once.' : 'Recheck authorization, authority state, expiry, subject and target ownership at use.',label:state.authorization === 'deny' ? 'Authorization denied' : state.status === 'consumed' ? 'Consumed · demo' : projection.canSimulateAdmission ? 'Ready to simulate' : 'Waiting',tone:state.authorization === 'deny' ? 'red' : projection.canSimulateAdmission || state.status === 'consumed' ? 'blue' : '',row:state.authorization === 'deny' ? 'fail' : projection.canSimulateAdmission || state.status === 'consumed' ? 'pass' : '',icon:'shield'},
  ];
  return {strip:`<div class="gate-strip" aria-label="Clearance checkpoints">${rows.map(row=>`<div class="${row.row}"><i aria-hidden="true"></i><span>${row.title.replace(' decision','').replace(' evidence','')}</span></div>`).join('')}</div>`,rows:`<div class="gate-rows">${rows.map(row=>`<div class="gate-row ${row.row}">${icon(row.icon)}<div><strong>${row.title}</strong><p>${row.detail}</p></div>${badge(row.label,row.tone)}</div>`).join('')}</div>`};
}

function clearancePanel() {
  const projection = clearanceProjection(state), status = CLEARANCE_STATUS[state.status], gates = authorityRows();
  const isSecret = state.operationId.startsWith('secret');
  return `<section class="panel"><header class="clearance-head"><div class="clearance-head-top"><div><div class="eyebrow">${environment().label.toUpperCase()} / ${isSecret ? 'ACCESS CLEARANCE' : 'FLIGHT CLEARANCE'}</div><h2>${operation().label}</h2><p>${isSecret ? requirement().label : 'Runway system · flight manifest 2048'}</p></div>${badge(status.label,status.tone,true)}</div><div class="clearance-mode">${icon(state.reviewMode === 'automatic' ? 'bolt' : 'users')}${state.reviewMode === 'automatic' ? 'Automatic policy decision' : 'Manual review · two eligible people'}</div><dl class="clearance-facts">${fact('Allowed operation',operation().action)}${fact('Approved consumer',operation().consumer)}${fact('Manifest','runway-system/2048 @ 8c3f91e7',true)}${fact('Environment profile',`${state.environment} / revision ${state.targetRevision} / epoch ${42 + state.targetRevision - 7}`)}${fact(isSecret ? 'Secret generation' : 'Binding snapshot',isSecret ? `rsec_demo_${state.environment}_${state.requirementId} / generation 8` : 'environment-bindings / revision 7',true)}${fact('Approval policy',projection.policy,true)}</dl></header>
  ${gates.strip}<div class="decision-body"><div class="decision-copy"><h3>${status.title}</h3><p>${status.detail}</p></div>${gates.rows}<div class="gate-controls">${clearanceActions(state).map(action=>`<button class="button primary" id="primary-demo-action" data-action="${action.id}">${action.label}</button>`).join('')}${state.status === 'pending' ? '<a class="button" href="#approval-request">Review request · demo</a>' : ''}${['draft','pending','unavailable'].includes(state.status) ? '<button class="button quiet" data-action="cancel">Cancel demo request</button>' : ''}<button class="button quiet gate-reset" data-action="reset">Reset demo</button></div>${isSecret ? '<p class="clearance-notice">Intake, use and environment binding are separate operations. Approval to mint and store a credential does not grant permission to use it or deploy it.</p>' : ''}</div>
  <footer class="clearance-live-block"><p>Interactive simulation. OpenApproval and the executor are not connected to this page.</p><button class="button" disabled title="A live approval authority and qualified executor are required.">${icon('lock')}${operation().action}</button></footer></section>`;
}

function reviewPanel() {
  const projection = clearanceProjection(state);
  return `<section id="approval-request" class="panel approval-detail" aria-labelledby="approval-request-title"><header class="panel-head"><h2 id="approval-request-title">OpenApproval request</h2>${badge('Local review preview')}</header><div class="approval-detail-body"><div class="request-identity"><span>Request</span><code>${esc(projection.requestId || 'Not submitted')}</code></div>${state.reviewMode === 'manual' ? `<div class="quorum-row"><div><strong>${state.reviews.length} of 2 eligible reviews</strong><span>Platform owners · Release operators</span></div><div class="quorum-bars" aria-hidden="true">${[0,1].map(index=>`<i class="${state.reviews.length > index ? 'complete' : ''}"></i>`).join('')}</div></div><ul class="review-list">${CLEARANCE_REVIEWERS.filter(person=>person.eligible).map(person=>`<li><span><strong>${person.label}</strong><small>Eligible group membership · synthetic</small></span>${badge(state.reviews.some(review=>review.id === person.id) ? 'Reviewed' : state.status === 'pending' ? 'Awaiting review' : state.status === 'draft' ? 'Not requested' : 'Not reviewed',state.reviews.some(review=>review.id === person.id) ? 'blue' : '')}</li>`).join('')}</ul>${state.status === 'pending' ? `<div class="review-tool"><label><span>Simulated reviewer</span><select id="clearance-reviewer">${CLEARANCE_REVIEWERS.map(person=>`<option value="${person.id}" ${reviewerId === person.id ? 'selected' : ''}>${person.label}</option>`).join('')}</select></label><button class="button primary" data-action="review">Simulate approval</button><button class="button" data-action="reject">Simulate rejection</button></div>` : ''}<p class="review-note">Review identities and group eligibility come from the trusted authority in the production design. Selecting a name here changes only the demo.</p>` : `<div class="automatic-record">${icon('bolt')}<div><strong>Automatic decisions are recorded approvals.</strong><p>The policy version, subject and evidence are retained with the outcome. An agent does not approve its own request or provide an <code>approved: true</code> flag.</p></div></div>`}<p class="review-note">This local request detail demonstrates the approval-page handoff. It does not open a live request, send a notification or issue an approval.</p></div></section>`;
}

function records() {
  const projection = clearanceProjection(state);
  let message = 'I can request clearance for this exact operation and follow its status.';
  if (state.status === 'pending') message = 'Clearance is pending. I can resume this same request after review; the operation has not started.';
  if (state.status === 'unavailable') message = 'The current approval state is unavailable. I will reconcile this request before continuing.';
  if (state.status === 'approved') message = 'The demo approval is recorded. Runway must still admit the exact operation under current authorization.';
  if (['stale','expired','revoked','denied','cancelled'].includes(state.status)) message = `This request is ${state.status}. It cannot authorize another operation.`;
  if (state.status === 'blocked') message = 'The approval does not satisfy the independent admission requirements. Dispatch remains blocked.';
  if (state.status === 'consumed') message = 'The demo clearance was consumed once. No live operation was executed.';
  return `<div class="clearance-records"><section class="panel"><header class="panel-head"><h2>Agent receipt</h2>${badge('References + status','blue')}</header><div class="clearance-receipt"><p>${message}</p><dl>${fact('Request',projection.requestId || 'Not submitted',!!projection.requestId)}${fact('Decision',projection.decisionId || 'Pending',!!projection.decisionId)}${fact('Outcome',projection.decisionOutcome || 'Not decided')}${fact('Window',expiry(projection.expiresInSeconds))}${fact('Requests',String(projection.requestCount))}${fact('Submissions',String(projection.submitAttempts))}${fact('Reviewed subject',projection.reviewedSubject || 'Not submitted',!!projection.reviewedSubject)}</dl><p class="review-note">Non-authorizing references. No secret contents or private upload capabilities.</p></div></section><section class="panel"><header class="panel-head"><h2>Clearance activity</h2>${badge('Synthetic audit')}</header><ol class="activity">${state.events.slice().reverse().map(item=>`<li><span class="sequence">${String(item.sequence).padStart(2,'0')}</span><div><strong>${esc(item.title)}</strong><p>${esc(item.detail)}</p></div></li>`).join('')}</ol></section></div>`;
}

function render(focus) {
  root.innerHTML = `<header class="topbar"><a class="brand" href="index.html"><img src="runway.svg" width="28" height="28" alt="">Runway</a><span class="workspace-label">Builds & delivery</span><nav aria-label="Workspace navigation"><a href="manifest.html?environment=${state.environment}#legs">Flight manifest</a><a href="secrets.html?environment=${state.environment}&amp;requirement=${state.requirementId}">Secrets workspace</a>${appearance()}</nav></header>
  <main id="main-content" class="main clearances-main"><header class="page-heading"><div><div class="eyebrow">FLIGHT OPERATIONS / CLEARANCES</div><h1>Every clearance has a record.</h1><p>Automatic decisions and human reviews, with the evidence and scope that make them actionable.</p></div><div class="environment-switch" aria-label="Select clearance environment">${CLEARANCE_ENVIRONMENTS.map(item=>`<button data-environment="${item.id}" aria-pressed="${state.environment === item.id}">${item.label}</button>`).join('')}</div></header>
  <div class="demo-banner">${icon('info')}<p>Synthetic workflow preview. No live OpenApproval requests, approvals, credential operations or deployments are performed.</p>${badge('Interactive demo')}</div>
  <div class="clearance-layout"><aside class="clearance-aside" aria-label="Operation selection">${targetPicker()}</aside><div class="clearance-content">${clearancePanel()}${reviewPanel()}${records()}</div></div>
  <section class="scenario clearance-scenario" aria-label="Clearance demo scenario"><div><h2>Explore the decision and the failure path.</h2><p>Pending retries keep one request. Changed inputs and expired decisions need fresh clearance.</p></div><label><span>Demo scenario</span><select id="clearance-scenario">${CLEARANCE_SCENARIOS.map(item=>`<option value="${item.id}" ${state.scenario === item.id ? 'selected' : ''}>${item.label}</option>`).join('')}</select></label></section>
  <footer class="footer clearance-footer"><span>OpenApproval records the decision. Verify supplies evidence. Runway admits the exact operation.</span><a href="index.html">Flight operations</a><a href="architecture/2026-12-10-runway-openapproval-clearance.md">Clearance integration plan</a><a href="architecture/2026-12-10-runway-secret-intake.md">Secure intake plan</a></footer></main>`;
  if (focus) (root.querySelector(focus) || root.querySelector('[data-action="reset"]'))?.focus({preventScroll:true});
}

function reset(selection = {}) {
  state = createClearanceDemo({environment:state.environment,operationId:state.operationId,requirementId:state.requirementId,scenario:state.scenario,...selection});
  reviewerId = 'alex';
}

root.addEventListener('click', event => {
  const target = event.target.closest('button');
  if (!target || target.disabled) return;
  let focus = '#primary-demo-action';
  if (target.dataset.environment) {reset({environment:target.dataset.environment});focus=`[data-environment="${state.environment}"]`;}
  if (target.dataset.operation) {reset({operationId:target.dataset.operation});focus=`[data-operation="${state.operationId}"]`;}
  if (target.dataset.action === 'reset') reset();
  else if (target.dataset.action) {
    state = advanceClearanceDemo(state,target.dataset.action,{reviewer:reviewerId});
    if (target.dataset.action === 'review' && state.status === 'pending') {
      reviewerId = CLEARANCE_REVIEWERS.find(person=>person.eligible && !state.reviews.some(review=>review.id === person.id))?.id ?? reviewerId;
      focus = '#clearance-reviewer';
    }
  }
  render(focus);
  const lastEvent = state.events.at(-1);
  document.getElementById('clearances-announcement').textContent = `${lastEvent.title}. ${lastEvent.detail}`;
});

root.addEventListener('change', event => {
  if (event.target.id === 'clearance-reviewer') {reviewerId=event.target.value;return;}
  if (event.target.id !== 'clearance-scenario') return;
  reset({scenario:event.target.value});
  render('#clearance-scenario');
  document.getElementById('clearances-announcement').textContent = 'Demo scenario changed. Submit the synthetic request to explore this path.';
});
render();
