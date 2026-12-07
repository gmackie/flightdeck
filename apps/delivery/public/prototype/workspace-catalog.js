(function (root, factory) {
  'use strict';
  const Catalog = factory();
  root.BranchlineWorkspaceCatalog = Catalog;
  if (typeof module === 'object' && module.exports) module.exports = Catalog;
})(typeof window === 'undefined' ? globalThis : window, function () {
  'use strict';
  const clone = value => JSON.parse(JSON.stringify(value));
  const key = 'branchline-workspace-v1';
  const adapters = ['Flightdeck native','Wrangler','Alchemy','Vercel','Terraform','OpenTofu','Atlantis','CDK','Pulumi','Kubernetes','cdk8s','Helm','Argo CD','Flux','Custom'];
  const initials = name => name.split(/\s+/).filter(Boolean).slice(0,2).map(p => p[0]).join('').toUpperCase();
  const component = (id,name,kind,provider,adapter) => ({id,name,kind,provider,adapter});
  const link = (from,to) => ({from,to});
  const projects = [
    {id:'commerce',name:'Commerce',key:'COM',description:'Checkout, orders and fulfillment across the commerce monorepo.',color:'mint',owner:'Maya Chen'},
    {id:'customer',name:'Customer platform',key:'CUS',description:'Identity and customer communications, independently released.',color:'blue',owner:'Alex Rivera'},
    {id:'intelligence',name:'Intelligence',key:'INT',description:'Search and analytics with isolated data and background pipelines.',color:'violet',owner:'Sam Okafor'}
  ];
  const systems = [
    {
      id:'gmacko',projectId:'customer',name:'Gmacko',description:'A coordinated multi-package system with staged deployments to Europe and North America.',repo:'gmackie/gmacko',root:'systems/gmacko',owner:'@gmackie',ownerInitials:'GM',adapters:['Alchemy','Wrangler'],journey:'System journey completion',journeyPopulation:'Eligible requests in the selected region',policy:'flight-clearance/v3',schema:'v17',artifact:'unbuilt',blueArtifact:'none',
      dataset:{id:'gmacko-safe-v17',name:'Gmacko staging 17',source:'Synthetic D1 + R2 fixtures',policy:'gmacko-safe/v3',mode:'Production-shaped synthetic identities and linked documents',rows:24000,objects:600},
      components:['a','b','c','d','e'].map(x=>component('worker-'+x,'worker-'+x,'service','Workers','Alchemy')).concat([component('coordination','System coordination','state','Durable Objects','Alchemy'),component('records','System records','database','D1','Alchemy'),component('objects','System objects','object-store','R2','Alchemy')]),
      dependencies:[link('worker-a','worker-b'),link('worker-a','worker-c'),link('worker-b','coordination'),link('worker-c','records'),link('worker-d','objects'),link('worker-e','records')]
    },
    {
      id:'hiring-platform',projectId:'customer',name:'Hiring platform',description:'Candidate hub, requisitions, scheduling, interviews and onboarding in one isolated system.',repo:'acme/hiring-platform',root:'systems/hiring',owner:'Talent platform',ownerInitials:'TP',adapters:['Flightdeck native'],journey:'Interview booking completion',journeyPopulation:'Eligible matured booking attempts',policy:'hiring-release/v3',schema:'v17',artifact:'8d2a71b',blueArtifact:'71e90ac',
      dataset:{id:'hiring-safe-v17',name:'Hiring staging 17',source:'Production-shaped D1 + R2',policy:'hiring-safe/v3',mode:'Synthetic identities with preserved application, slot and document relationships',rows:42000,objects:840},
      components:[component('apps-edge','Apps edge','service','Workers','Flightdeck native'),component('talent-core','Talent core','service','Workers','Flightdeck native'),component('scheduling-core','Scheduling core','service','Workers','Flightdeck native'),component('interview-core','Interview core','service','Workers','Flightdeck native'),component('process-worker','Durable processes','worker','Workers','Flightdeck native'),component('integration-worker','Connector effects','worker','Workers','Flightdeck native'),component('projection-worker','Read projections','worker','Workers','Flightdeck native'),component('realtime-agent-worker','Realtime + MCP','service','Workers','Flightdeck native'),component('domain-state','Domain ownership','state','Durable Objects','Flightdeck native'),component('read-model','Hiring projections','database','D1','Flightdeck native'),component('documents','Sanitized documents','object-store','R2','Flightdeck native'),component('events','Domain events','queue','Queues','Flightdeck native')],
      dependencies:[link('apps-edge','talent-core'),link('apps-edge','scheduling-core'),link('apps-edge','interview-core'),link('talent-core','domain-state'),link('scheduling-core','domain-state'),link('interview-core','domain-state'),link('process-worker','integration-worker'),link('domain-state','events'),link('events','projection-worker'),link('projection-worker','read-model'),link('realtime-agent-worker','events'),link('talent-core','documents')]
    },
    {
      id:'checkout',projectId:'commerce',name:'Checkout',description:'Storefront to receipt, including state, queues and object storage.',repo:'acme/commerce',root:'systems/checkout',owner:'Maya Chen',ownerInitials:'MC',adapters:['Wrangler','Vercel','Helm'],journey:'Checkout completion',journeyPopulation:'Eligible matured checkout attempts',policy:'checkout-release/v18',schema:'v18',artifact:'8fa26d9',blueArtifact:'8a04e12',
      dataset:{id:'staging-41',name:'Commerce staging 41',source:'Production-shaped D1 + Postgres + R2',policy:'commerce-safe/v7',mode:'Sanitized materialization',rows:240000,objects:1800},
      components:[component('web','Storefront','frontend','Vercel','Vercel'),component('api','Checkout API','service','Workers','Wrangler'),component('sessions','Sessions','state','Durable Objects','Wrangler'),component('orders','Orders','database','D1','Wrangler'),component('queue','Receipt queue','queue','Queues','Wrangler'),component('consumer','Receipt consumer','worker','Kubernetes','Helm'),component('assets','Product assets','object-store','R2','Wrangler'),component('ledger','Order ledger','database','Postgres','Helm'),component('payments','Payment sandbox','sandbox','Provider sandbox','Custom'),component('mail','Mail capture','sandbox','Stateful emulator','Custom')],
      dependencies:[link('web','api'),link('api','sessions'),link('api','orders'),link('api','queue'),link('queue','consumer'),link('consumer','ledger'),link('consumer','mail'),link('api','assets'),link('api','payments')]
    },
    {
      id:'fulfillment',projectId:'commerce',name:'Fulfillment',description:'Warehouse reservations, dispatch and shipment tracking.',repo:'acme/commerce',root:'systems/fulfillment',owner:'Jordan Lee',ownerInitials:'JL',adapters:['Terraform','Atlantis','Helm'],journey:'Dispatch completion',journeyPopulation:'Eligible matured dispatch attempts',policy:'fulfillment-release/v12',schema:'v12',artifact:'39c72a1',blueArtifact:'2c8d991',
      dataset:{id:'warehouse-23',name:'Warehouse staging 23',source:'Production-shaped Postgres + S3',policy:'warehouse-safe/v4',mode:'Sanitized snapshot restore',rows:88000,objects:420},
      components:[component('gateway','Dispatch gateway','service','Kubernetes','Helm'),component('reserve','Inventory reservations','service','Kubernetes','Helm'),component('jobs','Shipment jobs','queue','SQS','Terraform'),component('worker','Dispatch worker','worker','Kubernetes','Helm'),component('warehouse','Warehouse state','database','Postgres','Terraform'),component('labels','Shipment labels','object-store','S3','Terraform'),component('carrier','Carrier sandbox','sandbox','Provider sandbox','Custom')],
      dependencies:[link('gateway','reserve'),link('reserve','warehouse'),link('gateway','jobs'),link('jobs','worker'),link('worker','labels'),link('worker','carrier')]
    },
    {
      id:'identity',projectId:'customer',name:'Identity',description:'Authentication, tenant membership and scoped session management.',repo:'acme/customer-platform',root:'services/identity',owner:'Alex Rivera',ownerInitials:'AR',adapters:['Alchemy','Wrangler'],journey:'Sign-in completion',journeyPopulation:'Eligible matured sign-in attempts',policy:'identity-release/v9',schema:'v9',artifact:'e73fa12',blueArtifact:'c188e30',
      dataset:{id:'identity-18',name:'Identity staging 18',source:'Production-shaped D1 + Turso',policy:'identity-safe/v6',mode:'Synthetic identities with preserved relationships',rows:125000,objects:0},
      components:[component('auth','Auth edge','service','Workers','Alchemy'),component('sessions','Session coordinator','state','Durable Objects','Alchemy'),component('members','Tenant membership','database','D1','Alchemy'),component('profiles','Profile index','database','Turso','Alchemy'),component('events','Session events','queue','Queues','Wrangler'),component('idp','Identity provider sandbox','sandbox','Provider sandbox','Custom')],
      dependencies:[link('auth','sessions'),link('auth','members'),link('auth','profiles'),link('auth','idp'),link('sessions','events')]
    },
    {
      id:'notifications',projectId:'customer',name:'Notifications',description:'Transactional messages, preferences and delivery receipts.',repo:'acme/customer-platform',root:'services/notifications',owner:'Elena Park',ownerInitials:'EP',adapters:['CDK','Terraform'],journey:'Delivery completion',journeyPopulation:'Eligible matured delivery attempts',policy:'notifications-release/v6',schema:'v6',artifact:'7bc39d2',blueArtifact:'f2a81a4',
      dataset:{id:'messages-32',name:'Message staging 32',source:'Production-shaped Postgres + S3',policy:'messaging-safe/v5',mode:'Tokenized recipients with captured outbound delivery',rows:320000,objects:2100},
      components:[component('api','Delivery API','service','Lambda','CDK'),component('outbox','Delivery outbox','queue','SQS','CDK'),component('worker','Message sender','worker','Lambda','CDK'),component('preferences','Preferences','database','Postgres','Terraform'),component('templates','Message templates','object-store','S3','CDK'),component('capture','Outbound capture','sandbox','Stateful emulator','Custom')],
      dependencies:[link('api','preferences'),link('api','outbox'),link('outbox','worker'),link('worker','templates'),link('worker','capture')]
    },
    {
      id:'search',projectId:'intelligence',name:'Search',description:'Search API, query ranking and asynchronous index ingestion.',repo:'acme/intelligence',root:'systems/search',owner:'Sam Okafor',ownerInitials:'SO',adapters:['Vercel','Alchemy','Helm'],journey:'Query completion',journeyPopulation:'Eligible matured search attempts',policy:'search-release/v14',schema:'v14',artifact:'a65b3e9',blueArtifact:'9d4c008',
      dataset:{id:'search-57',name:'Search staging 57',source:'Production-shaped R2 + Postgres',policy:'search-safe/v8',mode:'Redacted documents with preserved size and access distribution',rows:64000,objects:12000},
      components:[component('web','Search experience','frontend','Vercel','Vercel'),component('api','Search edge','service','Workers','Alchemy'),component('rank','Ranking service','service','Kubernetes','Helm'),component('index','Search index','database','Postgres','Helm'),component('documents','Document corpus','object-store','R2','Alchemy'),component('ingest','Index ingestion','worker','Kubernetes','Helm')],
      dependencies:[link('web','api'),link('api','rank'),link('rank','index'),link('documents','ingest'),link('ingest','index')]
    },
    {
      id:'analytics',projectId:'intelligence',name:'Analytics',description:'Event ingestion, aggregates and the analytics reporting surface.',repo:'acme/intelligence',root:'systems/analytics',owner:'Priya Shah',ownerInitials:'PS',adapters:['CDK','Terraform','Helm'],journey:'Event processing',journeyPopulation:'Eligible matured event batches',policy:'analytics-release/v21',schema:'v21',artifact:'c39e10f',blueArtifact:'b875a23',
      dataset:{id:'events-64',name:'Analytics staging 64',source:'Production-shaped Postgres + S3',policy:'events-safe/v9',mode:'Tokenized events with retained timing and tenant cardinality',rows:780000,objects:3900},
      components:[component('ingress','Event ingress','service','Lambda','CDK'),component('stream','Event stream','queue','Kinesis','CDK'),component('aggregate','Aggregate worker','worker','Kubernetes','Helm'),component('warehouse','Aggregate store','database','Postgres','Terraform'),component('archive','Event archive','object-store','S3','CDK'),component('report','Reporting API','service','Kubernetes','Helm')],
      dependencies:[link('ingress','stream'),link('stream','aggregate'),link('aggregate','warehouse'),link('stream','archive'),link('report','warehouse')]
    }
  ];
  const text = (value,max=100) => typeof value === 'string' ? value.trim().slice(0,max) : '';
  const validText = (value,min,max) => typeof value === 'string' && value.trim().length >= min && value.trim().length <= max && !/[\u0000-\u001f\u007f]/.test(value);
  const slug = value => value.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,48) || 'workspace';

  class BranchlineWorkspaceCatalog {
    constructor(options = {}) {
      this.storage = options.storage || null;
      this._projects = clone(projects);
      this._systems = clone(systems);
      this._addedProjects = [];
      this._addedSystems = [];
      this.persistenceAvailable = Boolean(this.storage);
      try {
        const saved = JSON.parse(this.storage?.getItem(key) || 'null');
        if (saved?.version === 1) {
          for (const p of (Array.isArray(saved.projects) ? saved.projects.slice(0,100) : [])) this.addProject(p, false);
          for (const s of (Array.isArray(saved.systems) ? saved.systems.slice(0,300) : [])) this.addSystem(s, false);
        }
      } catch (_) { this.persistenceAvailable = false; }
    }

    projects() { return clone(this._projects); }
    systems({projectId} = {}) { return clone(this._systems.filter(s => !projectId || s.projectId === projectId)); }
    project(id) { return clone(this._projects.find(p => p.id === id) || null); }
    system(id) { return clone(this._systems.find(s => s.id === id) || null); }

    persist() {
      if (!this.storage) return;
      try {
        this.storage.setItem(key, JSON.stringify({version:1,projects:this._addedProjects,systems:this._addedSystems}));
        this.persistenceAvailable = true;
      } catch (_) { this.persistenceAvailable = false; }
    }

    uniqueId(name, rows) {
      const base = slug(name);
      let id = base, i = 2;
      while (rows.some(row => row.id === id)) id = base + '-' + i++;
      return id;
    }

    addProject(input = {}, save = true) {
      if (!validText(input.name,2,60)) return {ok:false,reason:'Use a project name between 2 and 60 characters.'};
      const name = input.name.trim();
      if (this._projects.some(p => p.name.toLowerCase() === name.toLowerCase())) return {ok:false,reason:'A project with that name already exists.'};
      if (this._projects.length >= 103) return {ok:false,reason:'This local prototype supports up to 100 added projects.'};
      if (input.owner != null && !validText(input.owner,1,80)) return {ok:false,reason:'Use an owner name between 1 and 80 characters.'};
      if (input.description != null && (typeof input.description !== 'string' || input.description.length > 240)) return {ok:false,reason:'Keep the project description within 240 characters.'};
      const project = {id:this.uniqueId(name,this._projects),name,key:slug(name).replace(/-/g,'').slice(0,3).toUpperCase(),description:text(input.description,240) || 'Project registered in this browser.',owner:text(input.owner,80) || 'You',color:['mint','blue','violet'][this._projects.length % 3],local:true};
      this._projects.push(project);
      this._addedProjects.push({name,owner:project.owner,description:project.description});
      if (save) this.persist();
      return {ok:true,project:clone(project)};
    }

    addSystem(input = {}, save = true) {
      const project = this._projects.find(p => p.id === input.projectId);
      if (!project) return {ok:false,reason:'Choose an existing project.'};
      if (!validText(input.name,2,60)) return {ok:false,reason:'Use a system name between 2 and 60 characters.'};
      const name = input.name.trim();
      if (this._systems.some(s => s.projectId === project.id && s.name.toLowerCase() === name.toLowerCase())) return {ok:false,reason:'This project already contains a system with that name.'};
      if (this._addedSystems.length >= 300) return {ok:false,reason:'This local prototype supports up to 300 added systems.'};
      if (input.repo != null && !validText(input.repo,1,140)) return {ok:false,reason:'Use a repository label between 1 and 140 characters.'};
      if (input.root != null && !validText(input.root,1,140)) return {ok:false,reason:'Use a source root between 1 and 140 characters.'};
      if (input.owner != null && !validText(input.owner,1,80)) return {ok:false,reason:'Use an owner name between 1 and 80 characters.'};
      const selected = Array.isArray(input.adapters) ? [...new Set(input.adapters.map(a=>a==='Branchline native'?'Flightdeck native':a))] : ['Custom'];
      if (!selected.length || selected.length > 10 || selected.some(a => !adapters.includes(a))) return {ok:false,reason:'Choose at least one supported deployment adapter.'};
      const id = this.uniqueId(name,this._systems), owner = text(input.owner,80) || project.owner;
      const system = {
        id,projectId:project.id,name,description:'Locally registered system. Connect an execution adapter in the production implementation.',repo:text(input.repo,140) || 'Unconnected repository',root:text(input.root,140) || '.',owner,ownerInitials:initials(owner),adapters:selected,journey:'Journey completion',journeyPopulation:'Eligible matured journey attempts',policy:id+'-release/v1',schema:'v1',artifact:'unbuilt',blueArtifact:'none',local:true,
        dataset:{id:id+'-synthetic-1',name:name+' synthetic seed',source:'Synthetic fixtures',policy:'synthetic-only/v1',mode:'Synthetic records; production source not connected',rows:1000,objects:0},
        components:[component('application',name+' application','service','Custom adapter',selected[0]),component('data','Synthetic dataset','database','Isolated fixture','Custom')],dependencies:[link('application','data')]
      };
      this._systems.push(system);
      this._addedSystems.push({projectId:project.id,name,repo:system.repo,root:system.root,owner,adapters:selected});
      if (save) this.persist();
      return {ok:true,system:clone(system)};
    }
  }
  BranchlineWorkspaceCatalog.ADAPTERS = Object.freeze(adapters.slice());
  return BranchlineWorkspaceCatalog;
});
