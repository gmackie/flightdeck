import {SECRET_ENVIRONMENTS, SECRET_REQUIREMENTS, SECRET_METHODS, SECRET_SCENARIOS, SECRET_PHASE_COPY, createSecretIntakeDemo, advanceSecretIntakeDemo, secretIntakeProjection, secretIntakeActions} from './secrets-demo.mjs';

const root = document.getElementById('secrets-app');
const query = new URLSearchParams(location.search);
const validChoice = (choices, value, fallback) => choices.some(item => item.id === value) ? value : fallback;
let state = createSecretIntakeDemo({
  environment: validChoice(SECRET_ENVIRONMENTS, query.get('environment'), 'staging'),
  requirementId: validChoice(SECRET_REQUIREMENTS, query.get('requirement'), 'cloudflare-deploy'),
});
const esc = value => String(value ?? '').replace(/[&<>"']/g, character => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]));
const icon = name => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${({
  lock:'<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3"/>',
  cloud:'<path d="M7 19a5 5 0 0 1-1-9.9A7 7 0 0 1 19 8a5.5 5.5 0 0 1 0 11H7Z"/>',
  window:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M7 6.5h.01M10 6.5h.01M8 13l3 2-3 2M14 17h3"/>',
  shield:'<path d="m12 3 8 3v6c0 4-4 7-8 9-4-2-8-5-8-9V6l8-3Z"/><path d="m8 12 3 3 5-6"/>',
  info:'<circle cx="12" cy="12" r="9"/><path d="M12 10v7M12 6.5h.01"/>',
  key:'<circle cx="8" cy="8" r="5"/><path d="m11.5 11.5 9 9M16 16l3-3M18.5 18.5l2-2"/>',
  check:'<path d="m5 12 4 4 10-10"/>',
})[name] || ''}</svg>`;
const badge = (label, kind = '') => `<span class="badge ${kind}">${esc(label)}</span>`;
const appearance = () => `<select class="appearance-picker" data-theme-picker aria-label="Appearance">${['system','light','dark'].map(value => `<option value="${value}" ${document.documentElement.dataset.themePreference === value ? 'selected' : ''}>${value[0].toUpperCase()+value.slice(1)}</option>`).join('')}</select>`;
const requirement = () => SECRET_REQUIREMENTS.find(item => item.id === state.requirementId);
const environmentLabel = () => SECRET_ENVIRONMENTS.find(item => item.id === state.environment).label;
const phaseKind = () => ['uncertain','reconciling','revoke_pending','expired'].includes(state.phase) ? 'amber' : ['stored','verified'].includes(state.phase) ? 'blue' : '';

function requirements() {
  return `<section class="panel"><header class="panel-head"><h2>Runway system</h2>${badge('3 requirements')}</header>${SECRET_REQUIREMENTS.map(item => `<button class="requirement" data-requirement="${item.id}" aria-pressed="${state.requirementId === item.id}"><span class="symbol">${icon(item.id === 'cloudflare-deploy' ? 'cloud' : 'key')}</span><span><strong>${item.name}</strong><small>${item.consumer}</small>${badge(item.sampleStatus, item.sampleStatus === 'Renewal due' ? 'amber' : '')}</span></button>`).join('')}</section>
  <section class="panel connections"><header class="panel-head"><h2>Connection readiness</h2></header><div class="connection-list"><div class="connection"><strong>Host capture bridge</strong><span>Not connected · qualification required</span></div><div class="connection"><strong>Cloudflare mint broker</strong><span>Runway handoff not connected</span></div><div class="connection"><strong>Runway storage and consumer checks</strong><span>No live credential operations</span></div></div><p class="connection-note">This preview accepts no credentials. Use the demo controls to explore the intended handoff.</p></section>`;
}

function progress() {
  const step = ({draft:0,requested:1,entry:1,supplied:2,uncertain:2,reconciling:2,stored:3,verified:4,revoke_pending:4,revoked:4,expired:1,cancelled:0})[state.phase];
  const paused = ['uncertain','reconciling','revoke_pending','expired'].includes(state.phase);
  return `<div class="progress" aria-label="Demo intake progress">${['Request','Supply privately','Store reference','Check consumer'].map((label,index) => `<div class="${index < step ? 'done' : index === step ? 'current' : ''} ${paused && index === Math.min(step,3) ? 'paused' : ''}"><i aria-hidden="true"></i><span>${label}</span></div>`).join('')}</div>`;
}

function privateEntry() {
  return `<section class="private-preview" aria-label="Protected credential entry design preview"><header>${icon('window')}<strong>Protected entry surface</strong>${badge('Preview only')}</header><div class="private-preview-body"><p><strong>${esc(requirement().name)}</strong> for ${esc(environmentLabel())}. Destination and consumer stay visible before submission.</p><div class="entry-placeholder" role="note">${icon('lock')}Protected entry field would appear here</div><div class="private-preview-footer"><span>Real credential entry disabled</span><span>Runway handoff pending</span></div></div></section>`;
}

function flowNote() {
  if (['uncertain','reconciling'].includes(state.phase)) return `<div class="flow-note amber">${icon('info')}<p>No new token and no repeated submission. The first storage operation must be reconciled.</p></div>`;
  if (state.phase === 'revoke_pending') return `<div class="flow-note amber">${icon('lock')}<p>Access requests are blocked while revocation is unresolved. A request acknowledgement does not prove provider revocation.</p></div>`;
  if (state.phase === 'expired' || state.phase === 'cancelled') return `<div class="flow-note">${icon('lock')}<p>This handoff is closed. Starting again creates a new request.</p></div>`;
  return `<div class="flow-note">${icon('shield')}<p>${state.method === 'cloudflare-mint' ? 'Target flow: the broker mints, captures and stores the token before the agent receives a reference and receipt.' : 'Target flow: the protected surface sends the credential directly to the approved Runway destination. The conversation receives only status, references and receipts.'}</p></div>`;
}

function intake() {
  const item = requirement(), copy = SECRET_PHASE_COPY[state.phase];
  const actions = secretIntakeActions(state);
  return `<section class="panel intake-panel" aria-label="Secret intake demo"><header class="detail-header"><div class="detail-title"><div><span class="eyebrow">${esc(environmentLabel())} / SECRET REQUEST</span><h2>${item.name}</h2><p>${item.purpose}</p></div>${badge(copy.status,phaseKind())}</div><dl class="request-facts"><div><dt>Destination</dt><dd>Registered Cloudflare account · demo</dd></div><div><dt>Allowed consumer</dt><dd>${item.consumer}</dd></div><div><dt>Requested scope</dt><dd>${item.scope}</dd></div><div><dt>Lifetime</dt><dd>${item.expiry}</dd></div><div><dt>Rotation policy</dt><dd>${item.rotation}</dd></div></dl></header>
  <div class="intake-body"><div class="method-switch" aria-label="Credential supply method">${SECRET_METHODS.map(method => `<button data-method="${method.id}" aria-pressed="${state.method === method.id}" ${method.id === 'cloudflare-mint' && item.id !== 'cloudflare-deploy' ? 'disabled title="Cloudflare minting is not configured for this requirement."' : ''}>${icon(method.id === 'cloudflare-mint' ? 'cloud' : 'window')}${method.label}</button>`).join('')}</div>${progress()}<div class="phase-copy"><h3>${copy.title}</h3><p>${copy.body}</p></div>${state.phase === 'entry' ? privateEntry() : ''}${flowNote()}<div class="phase-actions">${actions.map(action => `<button id="primary-demo-action" class="button primary" data-action="${action.id}">${action.label}</button>`).join('')}${['draft','requested','entry'].includes(state.phase) ? '<button class="button quiet" data-action="cancel">Cancel demo request</button>' : ''}${state.phase !== 'draft' ? '<button class="button quiet restart" data-action="reset">Start over</button>' : ''}${['uncertain','reconciling'].includes(state.phase) ? '<button class="button" disabled>Retry intake unavailable</button>' : ''}</div></div></section>`;
}

function records() {
  const projection = secretIntakeProjection(state);
  let response = 'I can request access for this environment. The credential will use a separate intake path.';
  if (state.phase === 'entry') response = 'Protected entry requested. I am waiting for the handoff status.';
  if (state.phase === 'supplied') response = 'Handoff acknowledged in the demo. Storage confirmation is pending.';
  if (['uncertain','reconciling'].includes(state.phase)) response = 'Storage is unresolved. I will reconcile the original request before trying again.';
  if (projection.reference) response = `The demo returned reference ${projection.reference}. ${state.phase === 'verified' ? 'The simulated consumer check passed.' : state.phase === 'revoked' ? 'The simulated provider confirmed revocation.' : state.phase === 'revoke_pending' ? 'New uses are blocked while revocation is pending.' : 'Consumer access still needs verification.'}`;
  if (['cancelled','expired'].includes(state.phase)) response = `The demo request ${state.phase}. A fresh request is required.`;
  return `<div class="record-grid"><section class="panel"><header class="panel-head"><h2>What the agent sees</h2>${badge('Metadata only','blue')}</header><div class="transcript"><div class="message"><span>YOU · DEMO CONVERSATION</span><p>Set up ${esc(requirement().name.toLowerCase())} for ${esc(environmentLabel())}.</p></div><div class="message agent"><span>AGENT · SIMULATED RESPONSE</span><p>${esc(response)}</p>${projection.reference ? `<div class="receipt"><dl><div><dt>Reference</dt><dd><code>${esc(projection.reference)}</code></dd></div><div><dt>Environment</dt><dd>${esc(environmentLabel())}</dd></div><div><dt>Consumer</dt><dd>${esc(projection.consumer)}</dd></div><div><dt>Receipt</dt><dd><code>${esc(projection.receiptId)}</code></dd></div></dl></div>` : ''}<p class="receipt-note">No credential contents, partial values, value hashes or one-use handoff capabilities.</p></div></div></section><section class="panel"><header class="panel-head"><h2>Request activity</h2>${badge('Synthetic receipts')}</header><ol class="activity">${state.events.slice().reverse().map((item,index) => `<li><span class="sequence">${String(state.events.length-index).padStart(2,'0')}</span><div><strong>${esc(item.title)}</strong><p>${esc(item.detail)}</p></div></li>`).join('')}</ol></section></div>`;
}

function render(focusSelector) {
  root.innerHTML = `<header class="topbar"><a class="brand" href="index.html"><img src="runway.svg" width="28" height="28" alt="">Runway</a><span class="workspace-label">Builds & delivery</span><nav aria-label="Workspace navigation"><a href="index.html">Flight operations</a><a href="manifest.html#secrets">Flight manifest</a>${appearance()}</nav></header>
  <main id="main-content" class="main"><header class="page-heading"><div><div class="eyebrow">ENVIRONMENTS / SECRETS</div><h1>Secrets, handled.</h1><p>Give people and agents a clear path from “access needed” to a verified reference.</p></div><div class="environment-switch" aria-label="Select environment">${SECRET_ENVIRONMENTS.map(item => `<button data-environment="${item.id}" aria-pressed="${state.environment === item.id}">${item.label}</button>`).join('')}</div></header>
  <div class="demo-banner">${icon('info')}<p>Synthetic workflow preview. Runway custody and the protected capture bridge are not connected. This page cannot accept real secrets.</p>${badge('Interactive demo')}</div>
  <div class="summary" aria-label="Sample requirement summary"><div><span>Requirements</span><strong>3</strong></div><div><span>Setup needed</span><strong class="warning">1</strong></div><div><span>Renewal due</span><strong class="warning">1</strong></div><div><span>Live stores</span><strong>0</strong></div></div>
  <div class="workspace-grid"><aside class="left-stack" aria-label="Secret requirements and connectivity">${requirements()}</aside>${intake()}</div>${records()}
  <section class="scenario" aria-label="Demo failure scenario"><div><h2>Make recovery part of the experience.</h2><p>Explore a lost acknowledgement, an expired entry request, or a pending revocation.</p></div><label><span>Demo scenario</span><select id="secret-scenario">${SECRET_SCENARIOS.map(item => `<option value="${item.id}" ${state.scenario === item.id ? 'selected' : ''}>${item.label}</option>`).join('')}</select></label></section>
  <footer class="footer"><span>References travel with the flight leg. Credentials remain outside its artifact bundles.</span><a href="manifest.html?environment=${state.environment}#secrets">Environment mappings</a><a href="clearances.html?environment=${state.environment}&amp;operation=secret-intake&amp;requirement=${state.requirementId}">Intake clearance</a><a href="clearances.html?environment=${state.environment}&amp;operation=secret-bind&amp;requirement=${state.requirementId}">Binding clearance</a><a href="architecture/2026-12-10-runway-secret-intake.md">Secure intake plan</a><a href="architecture/2026-12-10-runway-protected-credential-intake.md">Protected entry contract</a><a href="execution.html#fleet">Private fleet</a></footer></main>`;
  if (focusSelector) (root.querySelector(focusSelector) || root.querySelector('[data-action="reset"]'))?.focus({preventScroll:true});
}

function reset(selection = {}) {
  state = createSecretIntakeDemo({environment:state.environment,requirementId:state.requirementId,method:state.method,scenario:state.scenario,...selection});
}
root.addEventListener('click', event => {
  const target = event.target.closest('button');
  if (!target || target.disabled) return;
  let focus = '#primary-demo-action';
  if (target.dataset.environment) {reset({environment:target.dataset.environment});focus=`[data-environment="${state.environment}"]`;}
  if (target.dataset.requirement) {reset({requirementId:target.dataset.requirement,method:undefined,scenario:'normal'});focus=`[data-requirement="${state.requirementId}"]`;}
  if (target.dataset.method) {reset({method:target.dataset.method,scenario:'normal'});focus=`[data-method="${state.method}"]`;}
  if (target.dataset.action === 'reset') reset();
  else if (target.dataset.action) state = advanceSecretIntakeDemo(state,target.dataset.action);
  render(focus);
  document.getElementById('secrets-announcement').textContent = SECRET_PHASE_COPY[state.phase].title;
});
root.addEventListener('change', event => {
  if (event.target.id !== 'secret-scenario') return;
  reset({scenario:event.target.value});
  render('#secret-scenario');
  document.getElementById('secrets-announcement').textContent = 'Demo scenario changed. Start the demonstration to explore this path.';
});
render();
