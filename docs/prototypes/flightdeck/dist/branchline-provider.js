(function (root, factory) {
  'use strict';
  const provider = factory();
  root.BranchlineProvider = provider;
  if (typeof module === 'object' && module.exports) module.exports = provider;
})(typeof window === 'undefined' ? globalThis : window, function () {
  'use strict';
  const clone = value => JSON.parse(JSON.stringify(value));
  const ref = (kind, id) => kind + ':branchline/' + id;
  const scoped = (record, scope) => (!scope.projectId || scope.projectId === 'all' || record.projectId === scope.projectId)
    && (!scope.systemId || scope.systemId === 'all' || record.systemId === scope.systemId);

  function snapshot({builds, previews, releases, scope = {}}) {
    const source = builds.providerSnapshot(scope);
    const entities = clone(source.entities || []);
    const relations = clone(source.relations || []);
    const ids = new Set(entities.map(entity => entity.ref || entity.entityRef));
    const add = entity => {
      if (ids.has(entity.ref)) return;
      ids.add(entity.ref);
      entities.push({...entity, entityRef:entity.ref, simulated:true});
    };
    const relate = (from, type, to) => relations.push({from, type, to});

    for (const build of builds.list(scope)) {
      const manifest = builds.getCandidate(build.id);
      if (!manifest?.digest) continue;
      const manifestRef = ref('composition', manifest.digest);
      add({kind:'ArtifactManifest', id:manifest.id, ref:manifestRef, authority:'Flightdeck', spec:{
        digest:manifest.digest, projectId:manifest.projectId, systemId:manifest.systemId,
        sourceRevision:manifest.revision, repository:manifest.repository,
        root:manifest.root, artifacts:clone(manifest.artifacts), immutable:true
      }});
      relate(manifestRef, 'builtBy', ref('build', build.id));
      for (const artifact of manifest.artifacts) relate(manifestRef, 'contains', ref('artifact', artifact.digest));
      for (const receipt of [...(build.verificationHistory || []),build.verification].filter(receipt => receipt?.id)) {
        const evidenceRef = 'verification:verify/' + receipt.id;
        add({kind:'VerificationEvidence',id:receipt.id,ref:evidenceRef,authority:'Verify',projectedBy:'Flightdeck',spec:clone(receipt)});
        relate(evidenceRef,'evaluates',manifestRef);
        relate(ref('build',build.id),'hasEvidence',evidenceRef);
      }
    }

    const environments = previews.list(scope);
    for (const env of environments) {
      const environmentRef = ref('environment', env.id);
      add({kind:'Environment', id:env.id, ref:environmentRef, authority:'Flightdeck', spec:{
        projectId:env.projectId, systemId:env.systemId, name:env.name, type:'preview',
        state:env.state, generation:env.generation, desiredArtifact:env.artifact,
        manifestDigest:env.manifestDigest || null, buildId:env.buildId || null,
        expiresAt:env.expiresAt, resources:{ready:env.readyResources,total:env.resourceCount},
        dataset:{id:env.dataset.id,mode:env.dataset.mode},
        verification:{status:env.verification.status,runId:env.verification.runId,generation:env.verification.generation},
        archived:env.state === 'destroyed'
      }, links:{branchline:'#/previews/' + encodeURIComponent(env.id) + '/overview'}});
      relate(environmentRef, 'environmentOf', 'service:atlas/' + env.systemId);
      if (env.manifestDigest) relate(environmentRef, 'materializes', ref('composition', env.manifestDigest));
      if (env.buildId) relate(environmentRef, 'usesBuild', ref('build', env.buildId));
    }

    const deployments = releases.catalog().filter(record => scoped(record.meta, scope));
    for (const deployment of deployments) {
      const meta = deployment.meta, roll = deployment.snapshot.rollout;
      const releaseRef = ref('release', meta.systemId + '/' + meta.releaseId);
      const deploymentRef = ref('deployment', deployment.id);
      const environmentRef = ref('environment', meta.systemId + '/' + meta.environment);
      add({kind:'Environment', id:meta.systemId + '/' + meta.environment, ref:environmentRef, authority:'Flightdeck', spec:{
        projectId:meta.projectId, systemId:meta.systemId, name:meta.environment, type:'persistent',
        observationSource:'simulated deployment controller'
      }});
      add({kind:'Release', id:meta.releaseId, ref:releaseRef, authority:'Flightdeck', spec:{
        projectId:meta.projectId, systemId:meta.systemId, sourceRef:meta.branch,
        sourceRevision:meta.artifactManifest?.revision || null,
        manifestDigest:meta.manifestDigest || null, buildId:meta.buildId || null,
        candidateArtifact:roll.greenArtifact, admissionEvidenceId:roll.admissionEvidence,
        verificationReceipt:clone(meta.verificationReceipt || null),
        provenance:meta.artifactManifest ? 'build-backed' : 'seeded release fixture'
      }, links:{branchline:'#/deployments/' + encodeURIComponent(deployment.id) + '/release'}});
      add({kind:'Deployment', id:deployment.id, ref:deploymentRef, authority:'Flightdeck', spec:{
        projectId:meta.projectId, systemId:meta.systemId, releaseRef, environmentRef,
        state:roll.state, desired:{artifact:roll.greenArtifact,greenAllocation:roll.desired},
        observed:{greenAllocation:roll.observed,verdict:deployment.decision.verdict,
          evidenceQuality:deployment.sourceMode,controllerClock:deployment.snapshot.time},
        originalFailure:clone(deployment.historicalFailure),
        recoveryArtifact:roll.blueArtifact
      }, links:{branchline:'#/deployments/' + encodeURIComponent(deployment.id) + '/overview'}});
      relate(deploymentRef, 'deploys', releaseRef);
      relate(deploymentRef, 'targets', environmentRef);
      relate(releaseRef, 'releaseOf', 'service:atlas/' + meta.systemId);
      if (meta.buildId) relate(releaseRef, 'builtBy', ref('build', meta.buildId));
      if (meta.manifestDigest) relate(releaseRef, 'usesComposition', ref('composition', meta.manifestDigest));
      if (meta.verificationReceipt?.id) {
        const receipt=meta.verificationReceipt,evidenceRef='verification:verify/' + receipt.id;
        add({kind:'VerificationEvidence',id:receipt.id,ref:evidenceRef,authority:'Verify',projectedBy:'Flightdeck',spec:clone(receipt)});
        relate(releaseRef,'admittedBy',evidenceRef);
        relate(evidenceRef,'evaluates',ref('composition',meta.manifestDigest));
      }
    }

    const uniqueRelations = [...new Map(relations.map(relation => [JSON.stringify(relation),relation])).values()];
    for (const entity of entities) {
      entity.entityRef = entity.ref || entity.entityRef;
      entity.relations = uniqueRelations.filter(relation => relation.from === entity.entityRef)
        .map(relation => ({type:relation.type,targetRef:relation.to}));
    }
    const watermarks = {buildRevision:source.revision,previewClock:previews.time,
      deploymentClocks:deployments.map(deployment => ({id:deployment.id,time:deployment.snapshot.time}))};
    const fingerprint = builds.constructor.sha256(JSON.stringify({scope,entities,relations:uniqueRelations,watermarks}));
    return {...source, schema:'atlas-provider/v1', mode:'full_snapshot', scope:clone(scope),
      snapshotId:'branchline-demo-' + fingerprint.slice(0,20),cursor:'snapshot:' + fingerprint,
      consistency:'Read projection of independent local demo controllers; not a cross-entity transaction.',
      completeWithinScope:true, watermarks, entityCount:entities.length, entities, relations:uniqueRelations,
      counts:entities.reduce((counts,entity) => {counts[entity.kind]=(counts[entity.kind]||0)+1;return counts;},{}),
      authority:{...source.authority,Flightdeck:['builds','artifact manifests','environment intent','releases','deployment observations'],
        Verify:['verification policy','subject-bound receipts'],Atlas:['accepted service identity','accepted ownership'],
        Source:['repository identity','immutable source revisions']},
      delivery:{transport:'local demo projection',connected:false,commandsEndpoint:null,
        note:'Inspect or export this snapshot. Publishing it does not connect Atlas, Verify, or a source host.'}}
    ;
  }
  return {snapshot};
});
