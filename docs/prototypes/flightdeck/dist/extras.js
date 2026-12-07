(function () {
  'use strict';

  const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[character]));

  const adapters = [
    {name: 'Wrangler', id: 'wrangler', family: 'Cloudflare', detail: 'Workers, bindings, routes and preview resources.', owner: 'Manage', preview: 'Separate resources', traffic: 'Worker versions', recovery: 'Traffic + code'},
    {name: 'Alchemy', id: 'alchemy', family: 'Infrastructure', detail: 'Typed resource plans with environment-aware state.', owner: 'Manage', preview: 'Scoped stacks', traffic: 'Provider-dependent', recovery: 'Reconcile plan'},
    {name: 'Terraform / Atlantis', id: 'terraform', family: 'Infrastructure', detail: 'Existing plan, approval and apply ownership.', owner: 'Orchestrate', preview: 'Isolated state', traffic: 'Provider-dependent', recovery: 'Reviewed plan'},
    {name: 'CDK', id: 'cdk', family: 'Infrastructure', detail: 'Synthesized stacks and change-set receipts.', owner: 'Orchestrate', preview: 'Scoped stacks', traffic: 'Provider-dependent', recovery: 'Stack-specific'},
    {name: 'Vercel', id: 'vercel', family: 'Application', detail: 'Preview builds, deployment checks and aliases.', owner: 'Orchestrate', preview: 'Deployments', traffic: 'Alias / routing', recovery: 'Prior deployment'},
    {name: 'Kubernetes / Helm', id: 'kubernetes', family: 'Runtime', detail: 'Namespace resources and workload readiness.', owner: 'Manage', preview: 'Namespaces', traffic: 'Ingress adapter', recovery: 'Workload revision'},
    {name: 'Argo CD', id: 'argo', family: 'GitOps', detail: 'Desired-state changes through the existing controller.', owner: 'Orchestrate', preview: 'Applications', traffic: 'Rollout adapter', recovery: 'Git + reconcile'},
    {name: 'Custom runner', id: 'custom', family: 'Extension', detail: 'Bring an execution path and declare its guarantees.', owner: 'Observe first', preview: 'Declared capability', traffic: 'Declared capability', recovery: 'Declared capability'}
  ];

  function artifacts(ctx) {
    const badge = ctx.badge;
    // This released fixture has immutable accepted qualification; preview reruns do not change it.
    const verified = true;
    const rows = [
      ['api', 'Worker bundle', 'Wrangler', 'sha256:9c4e…721a', 'Acceptance passed'],
      ['checkout-ui', 'Static application', 'Vercel', 'sha256:31d8…0be4', 'Browser checks passed'],
      ['receipt-consumer', 'OCI image', 'Kubernetes / Helm', 'sha256:7bd0…249f', 'Replay checks passed'],
      ['schema-v18', 'Expand-only migration', 'D1 migration runner', 'sha256:2f81…a510', 'Compatibility passed']
    ];
    return `
      <div class="page-heading">
        <div><div class="eyebrow">TRACEABILITY</div><h1>Artifacts & evidence</h1><p class="muted">One release. Every input, output and decision connected.</p></div>
        <button class="btn btn-primary" data-action="show-artifact" data-id="r2026.12.05.3">Inspect manifest</button>
      </div>
      <section class="panel">
        <div class="panel-head"><div><h2>Release bundle <span class="mono">r2026.12.05.3</span></h2><span class="muted tiny">Commerce · production release · immutable manifest</span></div>${badge(verified ? 'Evidence attached' : 'Pending verification', verified ? 'green' : 'purple')}</div>
        <div class="panel-body">
          <div class="grid-3">
            <div><div class="stat-label">Source revision</div><div class="metric-number mono" style="font-size:1.5rem">4f9a2c8</div><p class="muted tiny">commerce-monorepo · main</p></div>
            <div><div class="stat-label">Deployable outputs</div><div class="metric-number">4</div><p class="muted tiny">3 applications · 1 schema change</p></div>
            <div><div class="stat-label">Production qualification</div><div class="metric-number mono" style="font-size:1.5rem">run-2816</div><p class="muted tiny">Accepted for this pinned release and its test inputs</p></div>
          </div>
        </div>
      </section>
      <div class="grid-2 section-gap">
        <section class="panel">
          <div class="panel-head"><h2>Monorepo change impact</h2>${badge('3 affected units', 'purple')}</div>
          <div class="panel-body">
            <div class="key-value"><span class="muted">Changed package</span><span class="mono">packages/pricing</span></div>
            <p class="muted">The dependency graph selects the build and verification work for this change.</p>
            <div class="list-row"><div><strong>api</strong><div class="muted tiny">Pricing API and order calculations</div></div>${badge('Build + test', 'blue')}</div>
            <div class="list-row"><div><strong>checkout-ui</strong><div class="muted tiny">Rendered totals and checkout contracts</div></div>${badge('Build + test', 'blue')}</div>
            <div class="list-row"><div><strong>receipt-consumer</strong><div class="muted tiny">Async totals and duplicate delivery</div></div>${badge('Build + test', 'blue')}</div>
            <p class="tiny muted">Source repositories preserve the code history. Release artifacts preserve exactly what will run.</p>
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>Evidence chain</h2><button class="btn btn-ghost btn-small" data-action="show-release-evidence">Open qualification</button></div>
          <div class="panel-body">
            <div class="list-row"><div><strong>System revision <span class="mono">system-prod.2026.12.05.3</span></strong><div class="muted tiny">Pinned services, bindings and policy</div></div>${badge('Resolved', 'green')}</div>
            <div class="list-row"><div><strong>Dataset <span class="mono">staging-41</span></strong><div class="muted tiny">Approved preview input · transform commerce-safe/v11</div></div>${badge('Approved', 'green')}</div>
            <div class="list-row"><div><strong>Production qualification <span class="mono">run-2816</span></strong><div class="muted tiny">Accepted history, faults and evaluator verdicts</div></div>${badge('Accepted', 'green')}</div>
            <div class="list-row"><div><strong>Schema <span class="mono">v18</span></strong><div class="muted tiny">Compatible with blue and green code</div></div>${badge('Expand-only', 'blue')}</div>
            <div class="callout" style="margin-top:1rem">The dataset is a verification input. Production deploys the application artifacts and migration; it does not receive a copy of preview data.</div>
            <p class="tiny muted">Newer preview scenario evidence is available in Verification. Preview revalidation does not alter this release snapshot.</p>
          </div>
        </section>
      </div>
      <section class="panel section-gap">
        <div class="panel-head"><h2>Deployable inventory</h2><span class="muted tiny">Pinned by digest</span></div>
        <div class="table-wrap"><table><thead><tr><th>Artifact</th><th>Deployment path</th><th>Digest</th><th>Verification</th><th><span class="sr-only">Action</span></th></tr></thead><tbody>
          ${rows.map(row => `<tr><td><strong>${row[0]}</strong><div class="muted tiny">${row[1]}</div></td><td>${row[2]}</td><td class="mono tiny">${row[3]}</td><td>${badge(verified ? row[4] : 'Evidence pending', verified ? 'green' : 'purple')}</td><td><button class="btn btn-ghost btn-small" data-action="show-artifact" data-id="${row[0]}">Inspect</button></td></tr>`).join('')}
        </tbody></table></div>
      </section>
      <div class="callout section-gap">Promote the same verified outputs across stages. A changed binding, policy, schema or data input can require new evidence.</div>
    `;
  }

  function wizard(ctx) {
    const state = ctx.state;
    const badge = ctx.badge;
    const open = Boolean(state.wizardOpen || state.wizardDone);
    if (!open) {
      return `<section class="panel section-gap"><div class="panel-body"><div class="page-heading" style="margin-bottom:0"><div><div class="eyebrow">ASSISTED SETUP</div><h2>Bring a whole system into view.</h2><p class="muted">Discover its deployment paths, choose ownership and rehearse a safe preview.</p></div><button class="btn btn-primary" data-action="wizard-start">Try setup wizard</button></div></div></section>`;
    }
    const step = Math.max(0, Math.min(3, Number(state.wizardStep) || 0));
    const created = state.wizardDone ? state.createdEnvironment : null;
    const name = escape(created?.name || state.wizardName || 'Commerce system');
    const owner = escape(created?.owner || state.wizardOwner || 'Platform engineering');
    const adapter = escape(created?.adapter || state.wizardAdapter || 'Alchemy');
    const steps = ['System', 'Ownership', 'Data', 'Rehearsal'];
    const progress = `<div class="progress-steps">${steps.map((label, index) => `<div class="step ${index < step || state.wizardDone ? 'done' : index === step ? 'active' : 'pending'}"><div class="step-line"></div><span>${label}</span></div>`).join('')}</div>`;
    let body = '';
    if (state.wizardDone) {
      body = `<div class="callout"><strong>Demo environment added.</strong> Your rehearsal created a simulated preview for ${name}, owned by ${owner}. Its operation and event receipts are available in the environment view.</div>
        <div class="grid-3" style="margin-top:1.25rem"><div class="key-value"><span class="muted">Deployment path</span><strong>${adapter}</strong></div><div class="key-value"><span class="muted">Safe baseline</span><strong class="mono">staging-41</strong></div><div class="key-value"><span class="muted">Cleanup policy</span><strong>After 8 hours</strong></div></div>
        <div style="display:flex;gap:.75rem;flex-wrap:wrap;margin-top:1.25rem"><button class="btn btn-primary" data-action="show-created">Open created preview</button><button class="btn btn-secondary" data-action="wizard-reset">Try another setup</button></div>`;
    } else if (step === 0) {
      body = `<h3>Name the system and its boundary</h3><p class="muted">Start with the applications and dependencies that should travel together.</p><div class="grid-2"><label class="field-label" for="wizard-name">System name<input id="wizard-name" name="wizard-name" type="text" maxlength="60" value="${name}" autocomplete="off"></label><label class="field-label" for="wizard-owner">Owner<input id="wizard-owner" name="wizard-owner" type="text" maxlength="60" value="${escape(state.wizardOwner || 'Platform engineering')}" autocomplete="off"></label></div><div class="list-row" style="margin-top:1rem"><div><strong>Demo Cloudflare account</strong><div class="muted tiny">Commerce workspace · scoped preview resources</div></div>${badge('Simulation', 'purple')}</div><p class="tiny muted">Discovery would propose a topology for review. This demo uses the Commerce system and example resources.</p>`;
    } else if (step === 1) {
      const choices = ['Alchemy', 'Wrangler', 'Terraform / Atlantis', 'CDK', 'Vercel', 'Kubernetes / Helm'];
      body = `<h3>Keep one writer for each resource</h3><p class="muted">Select a primary deployment path. Existing controllers remain part of the plan.</p><div class="adapter-grid">${choices.map(choice => `<button class="adapter-card ${choice === (state.wizardAdapter || 'Alchemy') ? 'selected' : ''}" data-action="wizard-select" data-adapter="${choice}" aria-pressed="${choice === (state.wizardAdapter || 'Alchemy')}"><strong>${choice}</strong><div class="tiny muted">${choice === (state.wizardAdapter || 'Alchemy') ? 'Selected deployment path' : 'Choose deployment path'}</div></button>`).join('')}</div><div class="grid-3" style="margin-top:1.25rem"><div><div class="stat-label">Preview resources</div><strong>Manage with ${adapter}</strong></div><div><div class="stat-label">Production changes</div><strong>Orchestrate approvals</strong></div><div><div class="stat-label">Existing shared services</div><strong>Observe</strong></div></div>`;
    } else if (step === 2) {
      body = `<h3>Choose the safe starting point</h3><p class="muted">Every branch pins an approved dataset revision and receives its own runtime identities.</p><div class="list-row"><div><strong class="mono">staging-41</strong><div class="muted tiny">Commerce-safe · D1 + R2 · transform commerce-safe/v11</div></div>${badge('Approved', 'green')}</div><div class="grid-3" style="margin-top:1.25rem"><div><div class="stat-label">Data policy</div><strong>Masked + synthetic</strong><p class="tiny muted">Relational integrity checked</p></div><div><div class="stat-label">Branch bindings</div><strong>Isolated resources</strong><p class="tiny muted">Explicit D1 and R2 targets</p></div><div><div class="stat-label">Side effects</div><strong>Sandbox destinations</strong><p class="tiny muted">Email and payment test endpoints</p></div></div><div class="callout">${state.dataset === 'published' ? 'Dataset <span class="mono">staging-42</span> is published and available for a new branch.' : 'The candidate dataset <span class="mono">staging-42</span> is unavailable until its classification review passes.'} This preview stays pinned to <span class="mono">staging-41</span>.</div>`;
    } else {
      body = `<h3>Review the rehearsal plan</h3><p class="muted">${name} will start with a bounded preview and explicit cleanup.</p><div class="grid-2"><div><div class="key-value"><span class="muted">Execution path</span><strong>${adapter}</strong></div><div class="key-value"><span class="muted">Safe baseline</span><span class="mono">staging-41</span></div><div class="key-value"><span class="muted">Applications</span><strong>3 services</strong></div><div class="key-value"><span class="muted">Resource ownership</span><strong>Declared per adapter</strong></div></div><div><div class="key-value"><span class="muted">Preview lifetime</span><strong>8 hours</strong></div><div class="key-value"><span class="muted">Verification</span><strong>Readiness + acceptance</strong></div><div class="key-value"><span class="muted">Release policy</span><strong>Human-reviewed</strong></div><div class="key-value"><span class="muted">Estimated spend</span><strong>Illustrative $0.42 / hour</strong></div></div></div><div class="callout amber" style="margin-top:1rem"><strong>Rehearsal only.</strong> This creates a simulated environment in this browser. A real installation would verify account permissions, adapter capabilities and isolation before execution.</div>`;
    }
    const controls = state.wizardDone ? '' : `<div style="display:flex;justify-content:space-between;gap:1rem;align-items:center;margin-top:1.5rem"><div>${step > 0 ? '<button class="btn btn-secondary" data-action="wizard-back">Back</button>' : '<span class="tiny muted">A few deliberate decisions. A complete preview.</span>'}</div><button class="btn btn-primary" data-action="${step === 3 ? 'wizard-create' : 'wizard-next'}">${step === 3 ? 'Create demo preview' : 'Continue'}</button></div>`;
    return `<section class="panel section-gap" id="setup-wizard"><div class="panel-head"><div><h2>Assisted setup</h2><span class="muted tiny">Your account. Your deployment paths.</span></div>${badge(state.wizardDone ? 'Rehearsal complete' : `Step ${step + 1} of 4`, state.wizardDone ? 'green' : 'purple')}</div><div class="panel-body">${progress}<div style="margin-top:1.5rem">${body}</div>${controls}</div></section>`;
  }

  function connections(ctx) {
    return `<div class="page-heading"><div><div class="eyebrow">MODULAR BY DESIGN</div><h1>Connections & setup</h1><p class="muted">A common view across the deployment paths your teams already use.</p></div><button class="btn btn-primary" data-action="wizard-start">Set up a system</button></div>
      <div class="grid-3">
        <section class="panel"><div class="panel-body"><div class="stat-label">Observe</div><h3>See what exists</h3><p class="muted">Read inventory, health and change receipts.</p></div></section>
        <section class="panel"><div class="panel-body"><div class="stat-label">Orchestrate</div><h3>Coordinate the owner</h3><p class="muted">Request work from an existing pipeline or controller.</p></div></section>
        <section class="panel"><div class="panel-body"><div class="stat-label">Manage</div><h3>Own the lifecycle</h3><p class="muted">Create, reconcile and retire explicitly scoped resources.</p></div></section>
      </div>
      ${wizard(ctx)}
      <section class="panel section-gap"><div class="panel-head"><div><h2>Deployment adapter catalog</h2><span class="muted tiny">Concept examples · availability is verified during a real installation</span></div>${ctx.badge('8 paths', 'neutral')}</div><div class="panel-body"><div class="adapter-grid">${adapters.map(adapter => `<button class="adapter-card" data-action="adapter-detail" data-id="${adapter.id}"><div style="display:flex;justify-content:space-between;gap:.5rem;align-items:center"><span class="tiny muted">${adapter.family}</span>${ctx.badge(adapter.owner, adapter.owner === 'Manage' ? 'purple' : adapter.owner === 'Orchestrate' ? 'blue' : 'neutral')}</div><h3>${adapter.name}</h3><p class="muted">${adapter.detail}</p><div class="tiny" style="display:grid;gap:.45rem;margin-top:1rem"><div class="key-value"><span class="muted">Preview</span><span>${adapter.preview}</span></div><div class="key-value"><span class="muted">Traffic</span><span>${adapter.traffic}</span></div><div class="key-value"><span class="muted">Recovery</span><span>${adapter.recovery}</span></div></div></button>`).join('')}</div></div></section>
      <div class="callout section-gap">Adapters declare their capabilities and return operation receipts. A missing traffic-control or recovery capability stays visible in the release plan.</div>`;
  }

  window.BranchlineExtras = { artifacts, connections };
})();
