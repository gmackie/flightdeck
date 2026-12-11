/* Cross-product links. A configured link does not establish a live provider connection. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.RunwayIntegrations = root.FlightdeckIntegrations = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const VERIFY_ORIGIN = 'https://verify-live-console-a7d4.comfygait128.chatgpt.site';
  const DEFAULT_DATAFLARE = 'https://observe.gmac.io/app';
  const STORAGE_KEY = 'flightdeck-integrations-v1';
  const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
  const PROJECT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
  const fields = {
    source: {max: 10, test: value => value === 'flightdeck'},
    systemId: {max: 128, test: value => ID.test(value)},
    planId: {max: 128, test: value => ID.test(value)},
    runId: {max: 128, test: value => ID.test(value)},
    legId: {max: 128, test: value => ID.test(value)},
    buildId: {max: 128, test: value => ID.test(value)},
    verificationId: {max: 128, test: value => ID.test(value)},
    checkId: {max: 128, test: value => ID.test(value)},
    checkName: {max: 160},
    repository: {max: 240, test: value => /^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(value) && !value.split('/').some(x => !x || x === '.' || x === '..')},
    root: {max: 240, test: value => value === '.' || /^[A-Za-z0-9_@][A-Za-z0-9_@./-]*$/.test(value) && !value.split('/').some(x => !x || x === '.' || x === '..')},
    ref: {max: 160, test: value => /^[A-Za-z0-9][A-Za-z0-9._/+@-]*$/.test(value) && !value.includes('..')},
    revision: {max: 64, test: value => /^[a-f0-9]{7,64}$/i.test(value)},
    attempt: {max: 4, test: value => /^[1-9][0-9]{0,3}$/.test(value)},
    artifactDigest: {max: 71, test: value => /^sha256:[a-f0-9]{64}$/i.test(value)},
    manifestDigest: {max: 71, test: value => /^sha256:[a-f0-9]{64}$/i.test(value)},
    status: {max: 24, test: value => ['pending','queued','running','waiting','passed','failed','succeeded','held','blocked','canceled','cancelled','inconclusive','unknown','outcome_unknown','rejected','expired','not_started'].includes(value)},
    reason: {max: 800}
  };
  function validateContext(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return {ok:false,reason:'No Runway context was supplied.'};
    input = {...input};
    for (const [canonical, alias] of [['revision','sourceRevision'],['runId','flightRunId']]) {
      if (input[alias] === undefined || input[alias] === null || input[alias] === '') continue;
      if (input[canonical] !== undefined && input[canonical] !== null && input[canonical] !== '' && input[canonical] !== input[alias]) return {ok:false,reason:'Conflicting '+canonical+' identities in Runway context.'};
      input[canonical] = input[alias];
    }
    const context = {source:'flightdeck'};
    for (const [key, rule] of Object.entries(fields)) {
      if (key === 'source') continue;
      const raw = input[key];
      if (raw === undefined || raw === null || raw === '') continue;
      if (typeof raw !== 'string' && !(key === 'attempt' && Number.isSafeInteger(raw))) return {ok:false,reason:'Invalid '+key+' in Runway context.'};
      const value = String(raw);
      if (value.length > rule.max || /[\u0000-\u0008\u000b-\u001f\u007f]/.test(value) || rule.test && !rule.test(value)) return {ok:false,reason:'Invalid '+key+' in Runway context.'};
      context[key] = value;
    }
    if (!context.runId && !context.buildId) return {ok:false,reason:'A flight or build identity is required for an exact handoff.'};
    const encoded = new URLSearchParams(context).toString();
    if (encoded.length > 6000) return {ok:false,reason:'The Runway context is too large to link.'};
    return {ok:true,context,encoded};
  }
  function validateBase(value) {
    if (typeof value !== 'string' || value.length > 400 || /[\s%\\]/.test(value) || /(?:^|\/)\.\.?\//.test(value)) return null;
    try {
      const url = new URL(value);
      if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || !/^\/(?:[A-Za-z0-9_-]+\/)*app\/?$/.test(url.pathname)) return null;
      return url.origin + url.pathname.replace(/\/$/, '');
    } catch (_) { return null; }
  }
  function defaults() { return {schema:1,dataflareBase:DEFAULT_DATAFLARE,dataflareMappings:{}}; }
  const copy = value => JSON.parse(JSON.stringify(value));
  function FlightdeckIntegrations(options) {
    options = options || {};
    let storage = options.storage;
    if (storage === undefined) { try { storage = globalThis.localStorage; } catch (_) { storage = null; } }
    let config = defaults();
    let persisted = true;
    try {
      const raw = storage && storage.getItem(STORAGE_KEY);
      if (raw && raw.length <= 60000) {
        const saved = JSON.parse(raw);
        const base = validateBase(saved.dataflareBase);
        if (saved.schema === 1 && base && saved.dataflareMappings && typeof saved.dataflareMappings === 'object' && !Array.isArray(saved.dataflareMappings)) {
          config.dataflareBase = base;
          for (const [id, mapping] of Object.entries(saved.dataflareMappings).slice(0,200)) {
            if (ID.test(id) && mapping && typeof mapping.projectId === 'string' && PROJECT.test(mapping.projectId) && (!mapping.dashboardId || typeof mapping.dashboardId === 'string' && PROJECT.test(mapping.dashboardId))) {
              Object.defineProperty(config.dataflareMappings,id,{value:{projectId:mapping.projectId,...(mapping.dashboardId?{dashboardId:mapping.dashboardId}:{})},enumerable:true,configurable:true,writable:true});
            }
          }
        }
      }
    } catch (_) { persisted = false; }
    function save() { try { if (storage) storage.setItem(STORAGE_KEY,JSON.stringify(config)); else persisted = false; } catch (_) { persisted = false; } }
    function settings() { return {...copy(config),persisted}; }
    function verify(context) {
      if (!context || !context.runId && !context.flightRunId && !context.buildId) return {url:VERIFY_ORIGIN,configured:true,connected:false,correlated:false,label:'Open Verify',reason:'Open the independent Verify workspace.'};
      const result = validateContext(context);
      if (!result.ok) return {url:VERIFY_ORIGIN,configured:true,connected:false,correlated:false,label:'Open Verify',reason:result.reason};
      return {url:VERIFY_ORIGIN+'/flightdeck.html#'+result.encoded,configured:true,connected:false,correlated:true,label:'Inspect in Verify',reason:'Incoming Runway context; verification evidence is not resolved.'};
    }
    function dataflare(context) {
      context = context || {};
      const mapping = Object.hasOwn(config.dataflareMappings,context.systemId || '') ? config.dataflareMappings[context.systemId] : null;
      const params = new URLSearchParams({from:'-24h'});
      let path = 'dashboards/fleet';
      if (mapping) {
        params.set('project',mapping.projectId);
        path = mapping.dashboardId ? 'dashboards/'+encodeURIComponent(mapping.dashboardId) : 'dashboards';
      }
      return {url:config.dataflareBase+'#/'+path+'?'+params.toString(),configured:true,connected:false,correlated:Boolean(mapping),label:mapping?'Open in Dataflare':'Open Dataflare',reason:mapping?'Dashboard mapping configured; live telemetry is not connected.':'Fleet dashboard. No Dataflare project is mapped to this system.',projectId:mapping?.projectId || null,dashboardId:mapping?.dashboardId || null};
    }
    function configure(change) {
      if (!change || typeof change !== 'object' || Array.isArray(change)) return {ok:false,reason:'Provide integration settings.'};
      const next = copy(config);
      if (change.dataflareBase !== undefined) {
        const base = validateBase(change.dataflareBase);
        if (!base) return {ok:false,reason:'Use an HTTPS Dataflare dashboard URL ending in /app, without credentials, a query, or a fragment.'};
        next.dataflareBase = base;
      }
      if (change.systemId !== undefined) {
        if (typeof change.systemId !== 'string' || !ID.test(change.systemId)) return {ok:false,reason:'Choose a valid system identity.'};
        if (change.remove) delete next.dataflareMappings[change.systemId];
        else {
          if (typeof change.projectId !== 'string' || !PROJECT.test(change.projectId)) return {ok:false,reason:'Enter the registered Dataflare project ID.'};
          if (change.dashboardId && (typeof change.dashboardId !== 'string' || !PROJECT.test(change.dashboardId))) return {ok:false,reason:'Enter a valid saved dashboard ID.'};
          Object.defineProperty(next.dataflareMappings,change.systemId,{value:{projectId:change.projectId,...(change.dashboardId?{dashboardId:change.dashboardId}:{})},enumerable:true,configurable:true,writable:true});
          if (Object.keys(next.dataflareMappings).length > 200) return {ok:false,reason:'This workspace supports 200 explicit Dataflare mappings.'};
        }
      } else if (change.projectId !== undefined || change.dashboardId !== undefined || change.remove) return {ok:false,reason:'Select a system before setting its Dataflare mapping.'};
      config = next;save();return {ok:true,settings:settings()};
    }
    function reset() { config = defaults();save();return settings(); }
    return {verify,dataflare,settings,configure,reset};
  }
  FlightdeckIntegrations.validateContext = validateContext;
  FlightdeckIntegrations.validateBase = validateBase;
  FlightdeckIntegrations.fields = fields;
  return FlightdeckIntegrations;
});
