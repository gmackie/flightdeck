const assert = require('node:assert/strict');
const Catalog = require('../dist/workspace-catalog.js');
const Previews = require('../dist/preview-store.js');
const createUI = require('../dist/preview-observatory.js');

const catalog = new Catalog();
const previews = new Previews({catalog});
const ui = {view:'environments',projectId:'all',systemId:'all'};
const messages = [];
const escape = value => String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const panel = createUI({ui,catalog,previews,esc:escape,icon:()=>'',render:()=>{},route:()=>{},toast:message=>messages.push(message),setHTML:()=>{}});
const act = (action,id) => panel.act(action,{dataset:{id}});

assert.match(panel.view(), /Systems in rehearsal/);
assert.equal(ui.observatoryId,'checkout-pr-148');
assert.match(panel.view(), /Checkout API/);
assert.equal(panel.view().includes('undefined'),false);

// Reference creates an actual PreviewStore environment and follows its lifecycle.
act('env-reference');
const hiringId=ui.observatoryId;
assert.equal(previews.get(hiringId).systemId,'hiring-platform');
assert.equal(previews.get(hiringId).dataset.mode,'synthetic');
assert.equal(previews.get(hiringId).state,'provisioning');
previews.tick(70);
assert.equal(previews.get(hiringId).verification.status,'passed');
assert.match(panel.view(), /Scheduling core/);
assert.match(panel.view(), /No external sandbox is declared/);

act('env-tab','tests');
const original=previews.get(hiringId);
act('env-review','verify-broken');
act('env-confirm','verify-broken');
assert.equal(previews.get(hiringId).generation,original.generation+1);
assert.notEqual(previews.get(hiringId).artifact,original.artifact);
previews.tick(48);
assert.equal(previews.get(hiringId).verification.status,'failed');
assert.match(panel.view(), /Verification blocks acceptance/);
assert.match(panel.view(), /Observed two durable effects/);

// Review binds the environment generation: intervening mutations reject it.
act('env-tab','data');
act('env-review','refresh-data');
const oldDataset=previews.get(hiringId).dataset.id;
assert.equal(previews.command(hiringId,'rebuild').ok,true);
act('env-confirm','refresh-data');
assert.equal(previews.get(hiringId).dataset.id,oldDataset);
assert.match(messages.at(-1), /changed/);
previews.tick(70);

// Teardown is reviewed, cannot be invoked as an unrestricted direct command,
// and remains in the selected view until observed complete.
act('env-tab','lifecycle');
act('env-command','destroy');
assert.notEqual(previews.get(hiringId).state,'destroying');
act('env-review','destroy');
act('env-confirm','destroy');
assert.equal(previews.get(hiringId).state,'destroying');
assert.equal(ui.observatoryFilter,'all');
previews.tick(8);
assert.equal(previews.get(hiringId).state,'destroyed');
assert.equal(previews.get(hiringId).resources.filter(r=>r.status!=='deleted').length,0);
assert.match(panel.view(), /0 resources remain/);
assert.equal(previews.get(hiringId).verification.status,'invalidated');

// Scope rejects cross-project selection instead of silently broadening access.
ui.projectId='commerce';ui.systemId='checkout';ui.observatoryFilter='all';
panel.normalizeSelection();
const selected=ui.observatoryId;
act('env-select',hiringId);
assert.equal(ui.observatoryId,selected);
assert.match(messages.at(-1), /outside the selected scope/);
act('env-reference');
assert.equal(ui.observatoryId,selected);
assert.match(messages.at(-1), /scope/);

console.log('preview-observatory: lifecycle, failure evidence, stale review and scope checks passed');
