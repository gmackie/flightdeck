// This fixture is a read-only presentation of the flight-manifest contract.
// Its literal digests are synthetic labels, not assertions about stored bytes.
const freeze = value => {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
};
const copy = value => structuredClone(value);
const DIGESTS = freeze({
  manifest: 'sha256:55e2d87f9a0b314655e2d87f9a0b314655e2d87f9a0b314655e2d87f9a0b3146',
  control: 'sha256:92b041ced7a536f892b041ced7a536f892b041ced7a536f892b041ced7a536f8',
  executor: 'sha256:a19d46e207c358bfa19d46e207c358bfa19d46e207c358bfa19d46e207c358bf',
  buildState: 'sha256:' + 'bd'.repeat(32),
  workflow: 'sha256:' + 'ac'.repeat(32),
  containerHost: 'sha256:' + 'ce'.repeat(32),
  container: 'sha256:dc67e90143b8a25fdc67e90143b8a25fdc67e90143b8a25fdc67e90143b8a25f',
});

export const DEMO_MANIFEST = freeze({
  manifest: {
    schema: 'runway.flight-manifest/v1',
    workspaceId: 'workspace-demo',
    systemId: 'runway-demo',
    source: {repositoryId: 'repository-demo', revision: '8b6e26b2dd3319f4d88c8b6e26b2dd3319f4d88c', treeDigest: 'sha256:' + '41'.repeat(32)},
    build: {id: 'build-demo-2048', recipeDigest: 'sha256:' + '73'.repeat(32), toolchainDigest: 'sha256:' + '24'.repeat(32)},
    bundles: [
      {id: 'control-worker', kind: 'worker', digest: DIGESTS.control, entrypoint: 'control/index.mjs', mediaType: 'application/vnd.runway.artifact-index.v1+json'},
      {id: 'executor-worker', kind: 'worker', digest: DIGESTS.executor, entrypoint: 'executor/index.mjs', mediaType: 'application/vnd.runway.artifact-index.v1+json'},
      {id: 'build-state-module', kind: 'module', digest: DIGESTS.buildState, entrypoint: 'build-state/index.mjs', mediaType: 'application/vnd.runway.artifact-index.v1+json'},
      {id: 'release-workflow-module', kind: 'module', digest: DIGESTS.workflow, entrypoint: 'delivery/index.mjs', mediaType: 'application/vnd.runway.artifact-index.v1+json'},
      {id: 'container-host-module', kind: 'module', digest: DIGESTS.containerHost, entrypoint: 'container-host/index.mjs', mediaType: 'application/vnd.runway.artifact-index.v1+json'},
      {id: 'build-image', kind: 'container', digest: DIGESTS.container, entrypoint: null, mediaType: 'application/vnd.oci.image.manifest.v1+json'},
    ],
    components: [
      {id: 'api', package: '@runway/control-plane', kind: 'worker', bundleId: 'control-worker', unitId: 'control-plane', exportName: null, hostComponentId: null},
      {id: 'build-state', package: '@runway/build-state', kind: 'durable-object', bundleId: 'build-state-module', unitId: 'control-plane', exportName: 'BuildDO', hostComponentId: null},
      {id: 'release-workflow', package: '@runway/delivery', kind: 'workflow', bundleId: 'release-workflow-module', unitId: 'control-plane', exportName: 'ReleaseWorkflow', hostComponentId: null},
      {id: 'executor', package: '@runway/executor', kind: 'worker', bundleId: 'executor-worker', unitId: 'runner-host', exportName: null, hostComponentId: null},
      {id: 'container-host', package: '@runway/container-host', kind: 'durable-object', bundleId: 'container-host-module', unitId: 'runner-host', exportName: 'BuildContainer', hostComponentId: null},
      {id: 'build-container', package: '@runway/build-container', kind: 'container', bundleId: 'build-image', unitId: 'runner-host', exportName: null, hostComponentId: 'container-host'},
    ],
    units: [
      {id: 'control-plane', workerComponentId: 'api', componentIds: ['api', 'build-state', 'release-workflow'], dependsOn: ['runner-host'], compatibilityDate: '2026-12-01', compatibilityFlags: ['nodejs_compat']},
      {id: 'runner-host', workerComponentId: 'executor', componentIds: ['executor', 'container-host', 'build-container'], dependsOn: [], compatibilityDate: '2026-12-01', compatibilityFlags: []},
    ],
    bindings: [
      {unitId: 'control-plane', name: 'BUILDS', kind: 'durable-object', target: 'build-state', access: 'read-write'},
      {unitId: 'control-plane', name: 'RELEASES', kind: 'workflow', target: 'release-workflow', access: 'read-write'},
      {unitId: 'control-plane', name: 'ARTIFACTS', kind: 'r2', target: 'artifacts', access: 'read-write'},
      {unitId: 'control-plane', name: 'EXECUTOR', kind: 'service', target: 'runner-host', access: 'read-write'},
      {unitId: 'control-plane', name: 'SOURCE_ACCESS', kind: 'secret', target: 'source-access', access: 'read'},
      {unitId: 'runner-host', name: 'BUILD_HOST', kind: 'durable-object', target: 'container-host', access: 'read-write'},
      {unitId: 'runner-host', name: 'BUILD_CONTAINER', kind: 'container', target: 'build-container', access: 'read-write'},
      {unitId: 'runner-host', name: 'REGISTRY_ACCESS', kind: 'secret', target: 'registry-access', access: 'read'},
    ],
  },
  digest: DIGESTS.manifest,
});

export const ENVIRONMENTS = freeze([
  {id: 'preview', name: 'Preview', revision: 3, description: 'Isolated candidate inspection', clearance: 'Verify + preview policy', strategy: 'Isolated target'},
  {id: 'staging', name: 'Staging', revision: 7, description: 'System qualification and recovery', clearance: 'Verify + recovery evidence', strategy: 'Qualify before promotion'},
  {id: 'production', name: 'Production', revision: 12, description: 'Progressive delivery and observation', clearance: 'Verify + environment clearance', strategy: 'Canary → observe → promote'},
]);
export const SCENARIOS = freeze([
  {id: 'mapped', name: 'References drafted', description: 'Every logical secret has a sample mapping. Provider access and readiness remain unobserved.'},
  {id: 'missing-staging', name: 'Missing staging mapping', description: 'Staging has no registry-access mapping. Its leg cannot be admitted.'},
  {id: 'missing-production', name: 'Missing production mapping', description: 'Production has no source-access mapping. Its leg cannot be admitted.'},
  {id: 'rotated-staging', name: 'Staging rotation revision changed', description: 'The tracked rotation revision changes the environment plan. Artifact digests remain unchanged.'},
]);
export const COMPONENT_LABELS = freeze({api: 'Control API', 'build-state': 'BuildDO', 'release-workflow': 'ReleaseWorkflow', executor: 'Runner host', 'container-host': 'BuildContainer', 'build-container': 'Build container image'});
export const UNIT_LABELS = freeze({'control-plane': 'Control plane', 'runner-host': 'Runner host'});
export const KIND_LABELS = freeze({worker: 'Worker', 'durable-object': 'Durable Object', workflow: 'Workflow', container: 'Container image'});

function inputChoice(value, choices, label) {
  if (!choices.some(choice => choice.id === value)) throw new RangeError(`Unknown ${label}.`);
  return value;
}

function environmentProfile(environment, scenario) {
  const number = ENVIRONMENTS.indexOf(environment) + 1;
  const changed = scenario === `missing-${environment.id}` ? 2 : scenario === 'rotated-staging' && environment.id === 'staging' ? 3 : 1;
  const accountId = 'd'.repeat(32);
  const profile = {
    workspaceId: 'workspace-demo', systemId: 'runway-demo', id: environment.id, revision: 'sha256:' + `${number}${changed}`.repeat(32),
    accountId, ownershipEpoch: 0, configurationDigest: 'sha256:' + `8${number}`.repeat(32),
    alchemy: {stack: 'runway-demo', stage: environment.id, providerVersion: '2.0.0-beta.88'},
    unitNames: DEMO_MANIFEST.manifest.units.map(unit => ({unitId: unit.id, workerName: `runway-demo-${unit.id}-${environment.id}`})),
    resources: [
      {requirementId: 'artifacts', kind: 'r2', accountId, resourceId: `demo-artifacts-${environment.id}`},
      {requirementId: 'release-workflow', kind: 'workflow', accountId, resourceId: `demo-release-workflow-${environment.id}`},
      {requirementId: 'runner-host', kind: 'service', accountId, resourceId: `runway-demo-runner-host-${environment.id}`},
      {requirementId: 'build-container', kind: 'container', accountId, resourceId: `registry.cloudflare.com/${accountId}/runway-demo/build-container@${DIGESTS.container}`},
    ],
    secrets: ['source-access', 'registry-access'].map(requirementId => ({
      requirementId, kind: 'secrets-store', accountId, storeId: 'a'.repeat(32),
      secretName: `runway-${requirementId}-${environment.id}`, rotationRevision: 'demo-rotation-1', semantics: 'mutable-slot',
    })),
  };
  if (scenario === `missing-${environment.id}`) {
    const missing = environment.id === 'staging' ? 'registry-access' : 'source-access';
    profile.secrets = profile.secrets.filter(secret => secret.requirementId !== missing);
  }
  if (scenario === 'rotated-staging' && environment.id === 'staging') {
    profile.secrets[0].rotationRevision = 'demo-rotation-2';
  }
  return profile;
}

export function manifestDemo({scenario = 'mapped', environment = 'staging'} = {}) {
  inputChoice(scenario, SCENARIOS, 'demo scenario');
  inputChoice(environment, ENVIRONMENTS, 'environment');
  const envelope = copy(DEMO_MANIFEST);
  const requirements = [...new Set(envelope.manifest.bindings.filter(binding => binding.kind === 'secret').map(binding => binding.target))];
  const profiles = ENVIRONMENTS.map(item => environmentProfile(item, scenario));
  const legs = ENVIRONMENTS.map((item, index) => {
    const profile = profiles[index];
    const missingRequirements = requirements.filter(requirement => !profile.secrets.some(secret => secret.requirementId === requirement));
    return {
      id: `demo-leg-${item.id}`, environmentId: item.id, dependsOn: index ? [`demo-leg-${ENVIRONMENTS[index - 1].id}`] : [],
      manifestDigest: envelope.digest, bundleDigests: envelope.manifest.bundles.map(bundle => bundle.digest),
      environmentRevision: profile.revision, configurationDigest: profile.configurationDigest,
      bindingSnapshotDigest: 'sha256:' + `${index+4}${scenario === `missing-${item.id}` ? 2 : scenario === 'rotated-staging' && item.id === 'staging' ? 3 : 1}`.repeat(32),
      profileRevision: profile.revision, missingRequirements, mappingStatus: missingRequirements.length ? 'missing_reference' : 'references_drafted',
      state: 'blocked', dispatchEnabled: false, providerObserved: false, verifyEvidence: 'not_connected',
      blockers: [
        ...missingRequirements.map(requirementId => ({code: 'SECRET_MAPPING_MISSING', requirementId, message: `Map ${requirementId} in ${item.name.toLowerCase()}.`})),
        {code: 'PAYLOAD_UNAVAILABLE', message: 'Materialize and verify the actual bundle bytes and OCI image.'},
        {code: 'CAPABILITY_UNOBSERVED', message: 'Qualify Alchemy and observe account capabilities, resource bindings, and secret access.'},
        {code: 'CLEARANCE_REQUIRED', message: 'Obtain current Verify evidence and exclusive target ownership for this exact plan.'},
      ],
    };
  });
  const selectedProfile = profiles.find(profile => profile.id === environment);
  return {
    schema: 'runway.flight-manifest-demo/v1', mode: 'local_planning', sample: true, synthetic: true, blobAvailable: false,
    digestAuthority: 'synthetic_labels_only', dispatchEnabled: false,
    envelope, profiles, legs, selectedEnvironment: environment, scenario,
    alchemyInput: {
      status: 'unqualified_draft', manifestDigest: envelope.digest,
      environmentId: environment, environmentRevision: selectedProfile.revision,
      configurationDigest: selectedProfile.configurationDigest,
      stack: selectedProfile.alchemy.stack, stage: selectedProfile.alchemy.stage,
      workers: envelope.manifest.units.map(unit => {
        const component = envelope.manifest.components.find(item => item.id === unit.workerComponentId);
        const bundle = envelope.manifest.bundles.find(item => item.id === component.bundleId);
        return {unitId: unit.id, workerName: selectedProfile.unitNames.find(item => item.unitId === unit.id).workerName,
          entrypoint: bundle.entrypoint, bundle: false, bundleDigest: bundle.digest, materializationRequired: true,
          compatibilityDate: unit.compatibilityDate, compatibilityFlags: unit.compatibilityFlags,
          packageBundles: envelope.manifest.components.filter(item => item.unitId === unit.id && item.kind !== 'container').map(item => ({componentId:item.id, bundleId:item.bundleId, digest:envelope.manifest.bundles.find(output => output.id === item.bundleId).digest}))};
      }),
      containers: envelope.manifest.components.filter(component => component.kind === 'container').map(component => ({
        componentId: component.id, unitId: component.unitId, hostComponentId: component.hostComponentId,
        image: selectedProfile.resources.find(resource => resource.requirementId === component.id && resource.kind === 'container').resourceId,
        buildDuringDeployment: false, registryAvailability: 'unobserved',
      })),
      secretMappings: copy(selectedProfile.secrets),
      deployEnabled: false,
    },
  };
}
