import {manifestDemo, ENVIRONMENTS, SCENARIOS, COMPONENT_LABELS, UNIT_LABELS, KIND_LABELS} from './manifest-demo.mjs';

const root = document.getElementById('manifest-app');
const query = new URLSearchParams(location.search);
const tabs = [{id:'bundles',label:'Artifact bundles'},{id:'legs',label:'Flight legs'},{id:'secrets',label:'Secret requirements'}];
const state = {
  tab: tabs.some(tab => tab.id === location.hash.slice(1)) ? location.hash.slice(1) : 'bundles',
  environment: ENVIRONMENTS.some(item => item.id === query.get('environment')) ? query.get('environment') : 'staging',
  scenario: SCENARIOS.some(item => item.id === query.get('scenario')) ? query.get('scenario') : 'mapped',
  component: 'build-state',
};
const esc = value => String(value ?? '').replace(/[&<>"']/g, character => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]));
const short = digest => digest.slice(0,19) + '…' + digest.slice(-6);
const icon = name => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${({
  box:'<path d="m12 3 9 5v9l-9 5-9-5V8l9-5Z"/><path d="m3 8 9 5 9-5M12 13v9M7.5 5.5l9 5"/>',
  worker:'<path d="m12 3 9 5v8l-9 5-9-5V8l9-5Z"/><path d="m9 9-3 3 3 3m6-6 3 3-3 3"/>',
  'durable-object':'<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v7c0 4 16 4 16 0V5M4 12v7c0 4 16 4 16 0v-7"/>',
  workflow:'<rect x="3" y="3" width="6" height="6" rx="1"/><rect x="15" y="15" width="6" height="6" rx="1"/><path d="M9 6h6a3 3 0 0 1 3 3v6M15 12l3 3 3-3"/>',
  container:'<rect x="3" y="5" width="18" height="15" rx="2"/><path d="M3 10h18M8 10v10M16 10v10M7 5V3h10v2"/>',
  arrow:'<path d="M4 12h16m-6-6 6 6-6 6"/>',
  lock:'<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3"/>',
  route:'<circle cx="5" cy="5" r="2"/><circle cx="19" cy="19" r="2"/><path d="M7 5h10a4 4 0 0 1 0 8H7a3 3 0 0 0 0 6h10"/>',
  download:'<path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/>',
  copy:'<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V4H4v12h4"/>',
  info:'<circle cx="12" cy="12" r="9"/><path d="M12 10v7M12 6.5h.01"/>',
  link:'<path d="m9 15 6-6M7 14l-2 2a3 3 0 0 0 4 4l4-4m-2-8 4-4a3 3 0 0 1 4 4l-2 2"/>',
  check:'<path d="m5 12 4 4 10-10"/>',
  warning:'<path d="m12 3 10 18H2L12 3ZM12 9v5M12 17v.01"/>',
})[name] || ''}</svg>`;
const appearance = () => `<select class="appearance-picker" data-theme-picker aria-label="Appearance">${['system','light','dark'].map(value => `<option value="${value}" ${document.documentElement.dataset.themePreference === value ? 'selected' : ''}>${value[0].toUpperCase()+value.slice(1)}</option>`).join('')}</select>`;
const badge = (label, kind = '') => `<span class="badge ${kind}">${esc(label)}</span>`;
const fact = (label, value, code = false) => `<div><dt>${esc(label)}</dt><dd>${code ? `<code>${esc(value)}</code>` : esc(value)}</dd></div>`;
const environmentButtons = () => `<div class="environment-switch" aria-label="Inspect an environment">${ENVIRONMENTS.map(item => `<button data-environment="${item.id}" aria-pressed="${state.environment === item.id}">${item.name}</button>`).join('')}</div>`;
const selectedLeg = demo => demo.legs.find(leg => leg.environmentId === state.environment);
const selectedProfile = demo => demo.profiles.find(profile => profile.id === state.environment);

function manifestHeader(demo) {
  const manifest = demo.envelope.manifest;
  return `<section class="manifest-identity" aria-label="Sample manifest identity">
    <div class="identity-top"><span class="identity-symbol">${icon('box')}</span><div><div class="eyebrow">RUNWAY / SYSTEM RELEASE</div><h2>Flight manifest <span>2048</span></h2></div>${badge('Demo · not deployable','neutral')}</div>
    <div class="identity-digest"><span>Manifest digest</span><code>${esc(demo.envelope.digest)}</code><button class="icon-button" data-action="copy-digest" aria-label="Copy sample manifest digest">${icon('copy')}</button></div>
    <div class="identity-footer"><span><i class="dot"></i>Synthetic provenance · payloads unavailable</span><span>Build <code>${esc(manifest.build.id)}</code></span><span>Source <code>${esc(manifest.source.revision.slice(0,12))}</code></span></div>
  </section>
  <dl class="manifest-stats">${[[manifest.bundles.length,'Artifact bundles'],[manifest.components.length,'Built packages'],[manifest.units.length,'Worker units'],[demo.legs.length,'Environment legs']].map(([number,label]) => `<div><dt>${label}</dt><dd>${number}</dd></div>`).join('')}</dl>`;
}

function bundles(demo) {
  const manifest = demo.envelope.manifest;
  const component = manifest.components.find(item => item.id === state.component);
  const unit = manifest.units.find(item => item.id === component.unitId);
  const bundle = manifest.bundles.find(item => item.id === component.bundleId);
  const siblings = manifest.components.filter(item => item.unitId === unit.id);
  const worker = manifest.components.find(item => item.id === unit.workerComponentId);
  const workerBundle = manifest.bundles.find(item => item.id === worker.bundleId);
  const containerHost = manifest.components.find(item => item.id === component.hostComponentId);
  const bindings = manifest.bindings.filter(binding => binding.unitId === unit.id);
  const explanation = {
    worker:'This package supplies the entrypoint for its Worker deployment unit.',
    'durable-object':'This package has its own immutable module bundle. The owning Worker exports its compiled class; namespace and migration state belong to the environment plan.',
    workflow:'This package has its own immutable module bundle. The owning Worker exports its compiled class; the environment plan creates or binds the Workflow resource.',
    container:'The container keeps its own OCI image digest. A Durable Object in its hosting Worker owns the Container class and environment binding.',
  }[component.kind];
  return `<div class="view-intro"><div><h2>Packages become deployable units.</h2><p>Each package is accounted for. Durable Objects and Workflows travel with the Worker that exports their classes.</p></div>${badge('Build once','accent')}</div>
  <div class="bundle-grid"><section class="panel package-panel" aria-label="Built packages"><header class="panel-header"><h3>Built packages</h3><span>${manifest.components.length} packages / ${manifest.bundles.length} bundles</span></header>
    ${manifest.units.map(item => `<section class="unit-group"><header><div>${icon('worker')}<strong>${esc(UNIT_LABELS[item.id])}</strong></div><span>Worker unit</span></header>${manifest.components.filter(entry => entry.unitId === item.id).map(entry => `<button class="package-row ${entry.id === state.component ? 'selected' : ''}" data-component="${entry.id}" aria-pressed="${entry.id === state.component}"><span class="package-icon">${icon(entry.kind)}</span><span class="package-name"><strong>${esc(COMPONENT_LABELS[entry.id])}</strong><small>${esc(entry.package)}</small></span><span class="package-type">${esc(KIND_LABELS[entry.kind])}</span></button>`).join('')}</section>`).join('')}
    <footer class="panel-footnote">${icon('info')}<p>Logical resources stay visible without creating separate Worker uploads for their classes.</p></footer>
  </section><section class="panel component-inspector" aria-label="Package inspector"><header class="panel-header"><h3>Package inspector</h3>${badge(KIND_LABELS[component.kind])}</header><div class="inspector-body"><div class="resource-symbol">${icon(component.kind)}</div><h2>${esc(COMPONENT_LABELS[component.id])}</h2><p class="inspector-copy">${explanation}</p><dl class="facts">${fact('Source package',component.package,true)}${fact('Deployment unit',UNIT_LABELS[component.unitId])}${fact(containerHost ? 'Host Durable Object' : 'Code export',containerHost ? COMPONENT_LABELS[containerHost.id] : component.exportName || 'Default Worker entrypoint',!!component.exportName)}${fact('Payload kind',bundle.kind === 'worker' ? 'Prebuilt Worker bundle' : bundle.kind === 'module' ? 'Prebuilt package module' : 'Pre-pushed OCI image')}${fact('Package bundle digest',bundle.digest,true)}${bundle.kind === 'module' ? fact('Owning Worker digest',workerBundle.digest,true) : ''}</dl>
    <div class="related-payload"><div class="section-caption">In this deployment unit</div><div class="resource-chips">${siblings.map(item => `<button data-component="${item.id}">${icon(item.kind)}${esc(COMPONENT_LABELS[item.id])}</button>`).join('')}</div></div>
    <details class="binding-details"><summary>Unit bindings <span>${bindings.length}</span></summary><div class="binding-list">${bindings.map(binding => `<div><code>${esc(binding.name)}</code><span>${esc(binding.kind)} · ${esc(binding.target)}</span></div>`).join('')}</div></details>
    <div class="adapter-note">${icon('box')}<div><strong>Alchemy consumes the built payload</strong><p>${bundle.kind !== 'container' ? '<code>bundle: false</code> preserves the materialized Worker output, including its package code. Deployment does not rebuild it.' : 'Use the pre-pushed image by digest. Deployment does not build or retag the image.'}</p></div></div>
  </div><footer class="panel-actions"><button class="button primary" data-tab="legs">Inspect flight legs </button></footer></section></div>`;
}

function blockerList(leg) {
  return `<div class="blockers"><h4>Required before this leg can fly</h4>${leg.blockers.map(blocker => `<div class="blocker ${blocker.code === 'SECRET_MAPPING_MISSING' ? 'missing' : ''}">${icon(blocker.code === 'SECRET_MAPPING_MISSING' ? 'warning' : 'lock')}<p>${esc(blocker.message)}</p></div>`).join('')}</div>`;
}

function legs(demo) {
  const leg = selectedLeg(demo);
  const profile = selectedProfile(demo);
  const environment = ENVIRONMENTS.find(item => item.id === state.environment);
  return `<div class="view-intro"><div><h2>Same artifacts. Explicit destinations.</h2><p>Flight legs resolve environment names, resources and secret references around the immutable release.</p></div>${badge('Alchemy','accent')}</div>
    <div class="leg-grid"><div class="leg-left"><section class="panel route-panel"><header class="panel-header"><h3>Environment legs</h3><span>One manifest</span></header><div class="leg-list">${ENVIRONMENTS.map((item,index) => {const current = demo.legs[index];return `<button class="leg-card ${state.environment === item.id ? 'selected' : ''}" data-environment="${item.id}" aria-pressed="${state.environment === item.id}"><span class="leg-step">${String(index+1).padStart(2,'0')}</span><span class="leg-title"><strong>${item.name}</strong><small>${item.description}</small><span class="leg-mapping ${current.missingRequirements.length ? 'missing' : ''}"><i class="dot"></i>${current.missingRequirements.length ? 'Missing secret mapping' : 'References drafted'}</span></span></button>`;}).join('')}</div><footer class="panel-footnote">${icon('link')}<p>Every leg carries <code>${esc(short(demo.envelope.digest))}</code>. Environment changes do not change the built artifacts.</p></footer></section>
    <section class="panel carry-panel"><header class="panel-header"><h3>Carried into every leg</h3></header><div class="carry-list">${demo.envelope.manifest.bundles.map(bundle => `<div>${icon(bundle.kind === 'module' ? 'box' : bundle.kind)}<span><strong>${esc(bundle.id)}</strong><code>${esc(short(bundle.digest))}</code></span>${badge('Same digest')}</div>`).join('')}</div></section></div>
    <section class="panel leg-inspector" aria-label="Environment leg inspector"><header class="panel-header"><div><span class="eyebrow">LEG ${String(ENVIRONMENTS.indexOf(environment)+1).padStart(2,'0')} / ENVIRONMENT</span><h2>${environment.name}</h2></div>${badge('Blocked','warning')}</header><div class="inspector-body"><p class="inspector-copy">${environment.description}. The sample plan has no current Verify, provider or ownership evidence.</p><dl class="facts">${fact('Profile revision',short(profile.revision),true)}${fact('Binding snapshot',short(leg.bindingSnapshotDigest),true)}${fact('Alchemy scope',`${profile.alchemy.stack} / ${profile.alchemy.stage}`,true)}${fact('Cloudflare account',profile.accountId,true)}${fact('Delivery policy',environment.strategy)}${fact('Clearance',environment.clearance)}</dl>
      <div class="section-caption">Worker target names</div><div class="target-list">${profile.unitNames.map(item => `<div><span>${esc(UNIT_LABELS[item.unitId])}</span><code>${esc(item.workerName)}</code></div>`).join('')}</div>${blockerList(leg)}
      <details class="code-details"><summary>Inspect Alchemy deployment input</summary><p>Normalized adapter input, not an executable Alchemy program. Worker bytes and registry availability still require verification.</p><pre>${esc(JSON.stringify(demo.alchemyInput,null,2))}</pre></details>
    </div><footer class="panel-actions"><a class="button" href="clearances.html?environment=${state.environment}&amp;operation=flight-leg">Clearance gates</a><button class="button" data-action="export">${icon('download')}Export draft</button><button class="button disabled" disabled title="Requires actual bundle bytes, qualified provider capabilities, current Verify evidence and target ownership.">${icon('lock')}Deploy leg</button></footer></section></div>`;
}

function secrets(demo) {
  const profile = selectedProfile(demo);
  const leg = selectedLeg(demo);
  const requirements = [...new Set(demo.envelope.manifest.bindings.filter(binding => binding.kind === 'secret').map(binding => binding.target))];
  return `<div class="view-intro"><div><h2>One requirement. An explicit mapping per environment.</h2><p>The manifest declares logical secrets. Each flight leg resolves them to Cloudflare-native references.</p></div></div>
    <section class="panel secret-workspace"><header class="secret-header"><div><h3>Environment mappings</h3><p>Secret values never enter this manifest or planner.</p></div>${environmentButtons()}</header><div class="secret-state"><span>${badge(state.environment.toUpperCase())}<strong>${leg.missingRequirements.length ? 'A required reference is missing' : 'References drafted; access unobserved'}</strong></span>${badge('Deployment blocked','warning')}</div>
      <div class="secret-grid">${requirements.map(requirementId => {const mapping = profile.secrets.find(secret => secret.requirementId === requirementId);const bindings = demo.envelope.manifest.bindings.filter(binding => binding.kind === 'secret' && binding.target === requirementId);return `<article class="secret-card ${mapping ? '' : 'missing'}"><header><span class="secret-icon">${icon('lock')}</span><div><h4>${esc(requirementId)}</h4><span>Logical secret requirement</span></div>${badge(mapping ? 'Drafted' : 'Missing',mapping ? '' : 'warning')}</header><dl class="facts">${fact('Consumed by',bindings.map(binding => UNIT_LABELS[binding.unitId]).join(', '))}${fact('Binding',bindings.map(binding => binding.name).join(', '),true)}${fact('Provider','Cloudflare Secrets Store')}${fact('Store',mapping?.storeId || 'No mapping',!!mapping)}${fact('Secret name',mapping?.secretName || 'No mapping',!!mapping)}${fact('Rotation revision',mapping?.rotationRevision || 'Not declared',!!mapping)}${fact('Access observation','Not observed')}</dl>${mapping ? `<p class="secret-reference">${icon('link')}<span>Reference only · follows the current secret value</span></p>` : `<div class="missing-message">${icon('warning')}<p>Add this requirement to the environment profile before requesting admission.</p></div>`}<a class="secret-manage" href="secrets.html?environment=${state.environment}&amp;requirement=${encodeURIComponent(requirementId)}">${mapping ? 'Review secure intake' : 'Set up this requirement'}</a><span aria-hidden="true"> · </span><a class="secret-manage" href="clearances.html?environment=${state.environment}&amp;operation=secret-bind&amp;requirement=${encodeURIComponent(requirementId)}">Binding clearance</a></article>`;}).join('')}</div>
      <footer class="secret-footer"><span>${icon('lock')}No secret material is requested, displayed or exported.</span><button class="text-button" data-tab="legs">Inspect this leg </button></footer>
    </section>
    <div class="secret-principles"><section class="panel"><span class="principle-icon">${icon('route')}</span><h3>Rotation changes the environment plan</h3><p>A Secrets Store reference is a mutable slot. Runway’s <code>rotationRevision</code> tracks policy state; it does not pin an immutable secret value.</p><p>A changed revision requires fresh environment planning and clearance. Bundle digests remain the same.</p></section><section class="panel"><span class="principle-icon">${icon('box')}</span><h3>Runtime secrets stay out of the build</h3><p>Built artifacts carry logical requirements. A deployment broker resolves environment references under scoped authority.</p><p>Provider support, access checks and state-secret handling must be qualified before an Alchemy adapter can apply a real plan.</p></section></div>`;
}

function render(focusId) {
  const demo = manifestDemo(state);
  const scenario = SCENARIOS.find(item => item.id === state.scenario);
  root.innerHTML = `<header class="topbar"><a class="brand" href="index.html"><img src="runway.svg" width="28" height="28" alt="">Runway</a><span class="workspace-label">Builds & delivery</span><nav aria-label="Workspace navigation"><a href="index.html#/flights">Flight plans</a><a href="execution.html">Execution providers</a>${appearance()}</nav></header>
  <main id="main-content" class="main"><header class="page-heading"><div><div class="eyebrow">DELIVERY / FLIGHT MANIFEST</div><h1>Flight manifest</h1><p>Build once. Carry the same artifacts through every environment.</p></div><button class="button" data-action="export">${icon('download')}Export demo manifest</button></header>
    <div class="demo-notice">${icon('info')}<p>Illustrative manifest with synthetic digests and unavailable payloads. No live release or Cloudflare account is connected.</p>${badge('Local demo','neutral')}</div>
    ${manifestHeader(demo)}
    <div class="tabs" role="tablist" aria-label="Flight manifest views">${tabs.map(tab => `<button id="${tab.id}-tab" role="tab" aria-selected="${state.tab === tab.id}" tabindex="${state.tab === tab.id ? '0' : '-1'}" aria-controls="manifest-content" data-tab="${tab.id}">${tab.label}</button>`).join('')}</div>
    <section id="manifest-content" role="tabpanel" aria-labelledby="${state.tab}-tab">${state.tab === 'bundles' ? bundles(demo) : state.tab === 'legs' ? legs(demo) : secrets(demo)}</section>
    <section class="scenario-panel" aria-label="Demo scenario"><div><span class="eyebrow">TRY THE CONTRACT</span><h3>Change the environment, keep the artifacts.</h3><p id="scenario-description">${scenario.description}</p></div><label><span>Demo scenario</span><select id="demo-scenario" aria-describedby="scenario-description">${SCENARIOS.map(item => `<option value="${item.id}" ${state.scenario === item.id ? 'selected' : ''}>${item.name}</option>`).join('')}</select></label></section>
    <footer class="footer"><span>Source pins inputs. Verify supplies evidence. OpenApproval records the decision.</span><a href="index.html#/flights">Flight plans</a><a href="execution.html#fleet">Hetzner fleet</a><a href="architecture/2026-12-10-runway-flight-manifests.md">Manifest architecture</a><a href="secrets.html">Secrets workspace</a><a href="architecture/2026-12-10-runway-cloudflare-secrets.md">Cloudflare secrets</a><a href="architecture.html#09-delivery">Deployment architecture</a></footer>
  </main>`;
  if (focusId) document.getElementById(focusId)?.focus({preventScroll:true});
}

let toastTimer;
function toast(message) {
  const element = document.getElementById('manifest-toast');
  element.textContent = message;
  element.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => element.classList.remove('visible'), 3500);
}

function switchTab(tab, focus = false) {
  if (!tabs.some(item => item.id === tab)) return;
  state.tab = tab;
  history.replaceState(null,'',`${location.pathname}${location.search}#${tab}`);
  render(focus ? `${tab}-tab` : undefined);
}

root.addEventListener('click', async event => {
  const target = event.target.closest('button');
  if (!target) return;
  if (target.dataset.tab) switchTab(target.dataset.tab, target.getAttribute('role') === 'tab');
  if (target.dataset.component) {state.component = target.dataset.component;render();root.querySelector(`.package-row[data-component="${state.component}"]`)?.focus({preventScroll:true});}
  if (target.dataset.environment) {state.environment = target.dataset.environment;render();root.querySelector(`[data-environment="${state.environment}"]`)?.focus({preventScroll:true});}
  if (target.dataset.action === 'copy-digest') {
    try {await navigator.clipboard.writeText(manifestDemo(state).envelope.digest);toast('Copied the synthetic sample digest.');}
    catch {toast('Clipboard access is unavailable. Select the digest to copy it.');}
  }
  if (target.dataset.action === 'export') {
    const payload = manifestDemo(state);
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload,null,2)+'\n'], {type:'application/json'}));
    const link = document.createElement('a');
    link.href = url;link.download = `runway-demo-flight-manifest-${state.environment}.json`;link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast('Exported the local demo and reference-only environment plans.');
  }
});
root.addEventListener('change', event => {
  if (event.target.id !== 'demo-scenario') return;
  state.scenario = event.target.value;
  if (state.scenario.endsWith('production')) state.environment = 'production';
  if (state.scenario.endsWith('staging')) state.environment = 'staging';
  render('demo-scenario');
  toast('Environment draft changed. Manifest and bundle digests are unchanged.');
});
root.addEventListener('keydown', event => {
  if (event.target.getAttribute('role') !== 'tab') return;
  const index = tabs.findIndex(tab => tab.id === state.tab);
  const keys = {ArrowRight:(index+1)%tabs.length,ArrowLeft:(index+tabs.length-1)%tabs.length,Home:0,End:tabs.length-1};
  if (keys[event.key] === undefined) return;
  event.preventDefault();switchTab(tabs[keys[event.key]].id,true);
});
window.addEventListener('hashchange', () => switchTab(location.hash.slice(1)));
render();
