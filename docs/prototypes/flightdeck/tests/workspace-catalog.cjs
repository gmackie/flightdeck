'use strict';
const assert = require('node:assert/strict');
const Catalog = require('../dist/workspace-catalog.js');
let passed = 0;
function test(name, run) { run(); passed++; console.log('PASS ' + name); }
function memoryStorage() {
  const values = new Map();
  return {getItem:key => values.get(key) || null,setItem:(key,value) => values.set(key,value)};
}

test('project scope resolves complete, connected system compositions', () => {
  const c = new Catalog();
  assert.equal(c.projects().length,3);
  assert.equal(c.systems().length,8);
  assert.deepEqual(c.systems({projectId:'commerce'}).map(s => s.id),['checkout','fulfillment']);
  assert.equal(c.system('missing'),null);
  for (const system of c.systems()) {
    assert.ok(c.project(system.projectId));
    const ids = new Set(system.components.map(component => component.id));
    for (const edge of system.dependencies) assert.ok(ids.has(edge.from) && ids.has(edge.to));
    assert.ok(system.dataset.policy && system.repo && system.root && system.journey);
  }
});

test('read results cannot mutate the source catalog', () => {
  const c = new Catalog();
  c.projects()[0].name = 'Changed';
  c.system('checkout').components[0].name = 'Changed';
  assert.equal(c.project('commerce').name,'Commerce');
  assert.equal(c.system('checkout').components[0].name,'Storefront');
});

test('registered projects and systems persist with stable references', () => {
  const storage = memoryStorage(), c = new Catalog({storage});
  const project = c.addProject({name:'Developer tools',owner:'Taylor Kim',description:'Internal development workflows.'});
  assert.equal(project.ok,true);
  const result = c.addSystem({projectId:project.project.id,name:'Build cache',repo:'acme/devtools',root:'services/cache',adapters:['Alchemy','Helm']});
  assert.equal(result.ok,true);
  assert.equal(result.system.owner,'Taylor Kim');
  assert.equal(result.system.dataset.source,'Synthetic fixtures');
  const restored = new Catalog({storage});
  assert.equal(restored.project(project.project.id).name,'Developer tools');
  assert.deepEqual(restored.system(result.system.id),result.system);
  assert.equal(restored.systems({projectId:project.project.id}).length,1);
});

test('duplicate names and invalid scope or adapters are rejected', () => {
  const c = new Catalog();
  assert.equal(c.addProject({name:'commerce'}).ok,false);
  assert.equal(c.addProject({name:'x'.repeat(61)}).ok,false);
  assert.equal(c.addSystem({projectId:'commerce',name:'Checkout'}).ok,false);
  assert.equal(c.addSystem({projectId:'missing',name:'New system'}).ok,false);
  assert.equal(c.addSystem({projectId:'commerce',name:'New system',adapters:['Pretend provider']}).ok,false);
  assert.equal(c.addSystem({projectId:'customer',name:'Checkout',adapters:['Wrangler']}).ok,true);
  assert.equal(c.systems({projectId:'customer'}).length,5);
});

test('storage corruption or denial does not prevent current-session management', () => {
  const c = new Catalog({storage:{getItem(){return '{invalid';},setItem(){throw new Error('Unavailable');}}});
  assert.equal(c.projects().length,3);
  assert.equal(c.persistenceAvailable,false);
  const p = c.addProject({name:'Current session'});
  assert.equal(p.ok,true);
  assert.ok(c.project(p.project.id));
  assert.equal(c.persistenceAvailable,false);
});

console.log(`${passed} workspace-catalog semantic checks passed.`);
