// Local planning only. Declarations cannot stand in for inventory or qualification receipts.
export const FLEET_DEFAULTS = Object.freeze({
  lane: 'container-pool',
  workload: 'trusted-build',
  transport: 'outbound-bridge',
  operationOutcome: 'unobserved',
});

export const FLEET_LANES = Object.freeze([
  {id: 'container-pool', name: 'Container CI pool', description: 'Qualified container workers, with per-job isolation and enforced resource limits.'},
  {id: 'database-serial', name: 'Database-coupled CI', description: 'Keep serialized scheduling, an exclusive database lease and scoped recovery.'},
  {id: 'production-host', name: 'Production-host lane', description: 'Retain an exact deployment target and its host scope; no generic build admission.'},
]);

export const FLEET_TRANSPORTS = Object.freeze([
  {id: 'outbound-bridge', name: 'Outbound compatibility bridge', description: 'Preferred additive path. Qualify the existing HTTPS polling and WebSocket agent contract for Runway; retain the Tailscale mesh.'},
  {id: 'workers-vpc', name: 'Workers VPC + cloudflared', description: 'Optional narrow HTTPS/JSON gateway. Bind its private service through Workers VPC and cloudflared; keep node mesh access on Tailscale.'},
  {id: 'direct-tailnet', name: 'Direct Worker → tailnet', description: 'Unsupported on an ordinary Worker. A private tailnet or MagicDNS name does not make the Worker a member of that network.'},
]);

export const FLEET_ADOPTION_PHASES = Object.freeze([
  {id: 'inventory', name: 'Inventory', description: 'Identify each real node, pool, lane and current authority before choosing the first pool.', evidence: ['Observed node identity, platform and container runtime', 'Actual resource capacity, lane placement and active operations', 'Current ForgeGraph scheduler and deployment grants']},
  {id: 'qualify', name: 'Qualify contract', description: 'Prove the control adapter preserves the existing agent contract.', evidence: ['Agent authentication, job IDs, heartbeats and reconnect behavior', 'Idempotent dispatch, cancellation acknowledgements and retry reconciliation', 'Per-node fenced leases, workload limits and clean workspace recovery']},
  {id: 'shadow', name: 'Shadow', description: 'Compare Runway plans with ForgeGraph observations without dispatching work.', evidence: ['Read-only receipts and explained routing differences', 'Matching source, toolchain, pool and cache trust scope', 'Separate accounting for container, database and production lanes']},
  {id: 'rehearse', name: 'Build & recover', description: 'Exercise qualified builds and recovery in an isolated pool or target.', evidence: ['Build, artifact and Verify receipts for pinned inputs', 'Agent disconnect, cancellation, duplicate and retry recovery', 'Database or deployment recovery appropriate to the lane']},
  {id: 'drain', name: 'Drain', description: 'Stop new ForgeGraph work for this pool and reconcile every existing operation.', evidence: ['Pool-scoped trigger freeze and drain acknowledgement', 'No active, unacknowledged, cancel-pending or ambiguous retry work', 'Observed completion or explicit reconciliation of every job']},
  {id: 'revoke', name: 'Revoke old scheduler', description: 'Remove old dispatch authority after the pool is drained.', evidence: ['Revoked ForgeGraph pool dispatch grant', 'Attempted old dispatch is rejected', 'Audit and an independently accessible recovery path retained']},
  {id: 'fence', name: 'Fence ownership', description: 'Acquire exclusive Runway pool ownership and fresh node leases against the final observed state.', evidence: ['Compare-and-swap pool ownership epoch', 'Per-node capacity reservations and stale-epoch rejection', 'Separate target ownership fence for deployment work']},
  {id: 'canary', name: 'Canary', description: 'Admit a measured first workload only after the required evidence is accepted.', evidence: ['Bounded pool canary and verified isolation/cleanup', 'Observed health, artifact integrity and capacity accounting', 'Accepted pool ownership or scoped recovery receipts']},
]);

const WORKLOADS = ['trusted-build', 'untrusted-build', 'target-deployment'];
const OUTCOMES = ['unobserved', 'reconciled', 'cancel-pending', 'retry-ambiguous', 'unknown'];
const requirement = (id, name, description) => ({id, name, description, observed: false});

export function planHetznerFleet(input = {}) {
  const safeInput = input && typeof input === 'object' ? input : {};
  const draft = Object.fromEntries(Object.keys(FLEET_DEFAULTS).map(key => [key, safeInput[key] ?? FLEET_DEFAULTS[key]]));
  const errors = [];
  const fields = {
    lane: FLEET_LANES.map(item => item.id),
    workload: WORKLOADS,
    transport: FLEET_TRANSPORTS.map(item => item.id),
    operationOutcome: OUTCOMES,
  };
  for (const [field, choices] of Object.entries(fields)) {
    if (!choices.includes(draft[field])) {
      errors.push({field, code: 'INVALID_OPTION', message: `Choose a supported ${field} option.`});
      draft[field] = null;
    }
  }

  const designBlockers = [];
  const block = (code, message) => designBlockers.push({code, message});
  if (draft.transport === 'direct-tailnet') {
    block('WORKER_HAS_NO_TAILNET_ROUTE', 'An ordinary Worker cannot directly fetch a private tailnet or MagicDNS endpoint. Choose a qualified outbound bridge or Workers VPC gateway.');
  }
  if (draft.lane === 'database-serial' && draft.workload === 'untrusted-build') {
    block('SHARED_DATABASE_TRUST_BOUNDARY', 'Untrusted changes cannot use the shared database lane. Use an isolated container pool and isolated test data.');
  }
  if (draft.lane === 'database-serial' && draft.workload === 'target-deployment') {
    block('DATABASE_LANE_IS_CI_ONLY', 'This lane is serialized database CI. Plan a target deployment through its separately qualified deployment lane.');
  }
  if (draft.lane === 'production-host' && draft.workload !== null && draft.workload !== 'target-deployment') {
    block('PRODUCTION_HOST_IS_NOT_BUILD_POOL', 'Production hosts are scoped deployment lanes. Generic trusted or untrusted builds require a separate qualified container pool.');
  }
  if (draft.lane === 'container-pool' && draft.workload === 'target-deployment') {
    block('BUILD_LEASE_IS_NOT_DEPLOYMENT_AUTHORITY', 'A container build lease does not authorize a production deployment. Use a target-scoped deployment adapter and ownership fence.');
  }

  const requirements = [
    requirement('inventory', 'Live inventory and capacity', 'Observe node identity, platform, runtime, resources and current lane membership; no node counts or availability have been loaded.'),
    requirement('agent-contract', 'Qualified deployed contract', 'Identify the actual deployed agent revision, then verify authenticated polling/WebSocket control, idempotency, heartbeats, reconnect, cancel acknowledgements and retries.'),
    requirement('node-leases', 'Per-node leases and limits', 'Reserve capacity per node and job, fence stale ownership epochs, and enforce CPU, memory and disk limits on each workload.'),
    requirement('cache-trust', 'Cache trust partitions', 'Bind cache access to tenant, repository, trust class, platform, source tree and toolchain; an untrusted job cannot write trusted outputs or read restricted artifacts.'),
  ];
  if (draft.lane === 'container-pool') {
    requirements.push(requirement('container-isolation', 'Isolated build workspaces', 'Qualify container isolation, job-scoped credentials, container resource enforcement and cleanup before reusing a worker.'));
  } else if (draft.lane === 'database-serial') {
    requirements.push(requirement('database-lease', 'Serialized database access', 'Retain one active database job per protected resource, an exclusive database lease, trusted inputs and a tested restore boundary.'));
  } else if (draft.lane === 'production-host') {
    requirements.push(requirement('deployment-target', 'Exact target authority', 'Qualify a dedicated deployment adapter with target-scoped credentials, Verify evidence, a target ownership fence and independent recovery.'));
  }
  requirements.push(requirement('evidence', 'Artifact and recovery evidence', 'Bind Source inputs, BuildDO job attempts and Verify receipts to exact artifacts. Qualify failure recovery before authority moves.'));

  const transferBlockers = [
    {code: 'INVENTORY_NOT_CONNECTED', message: 'Live fleet inventory is not connected.'},
    {code: 'QUALIFICATION_NOT_OBSERVED', message: 'Adapter, node lease, isolation and recovery evidence has not been observed.'},
    {code: 'OWNERSHIP_NOT_TRANSFERRED', message: 'ForgeGraph retains scheduling authority until pool drain, revocation and fencing are proven.'},
  ];
  if (draft.operationOutcome !== 'reconciled') {
    const outcomes = {
      unobserved: 'In-flight job outcomes have not been observed.',
      'cancel-pending': 'Cancellation is still pending; a request alone does not prove the job stopped.',
      'retry-ambiguous': 'A retry has an ambiguous prior attempt; reconcile it before new ownership.',
      unknown: 'An operation has an unknown outcome; reconcile it before new ownership.',
    };
    transferBlockers.push({code: 'OPERATIONS_UNRECONCILED', message: outcomes[draft.operationOutcome] || 'Operation state is not valid.'});
  } else {
    transferBlockers.push({code: 'RECONCILIATION_RECEIPTS_REQUIRED', message: 'The declared reconciliation assumption still needs independently observed receipts.'});
  }

  return {
    kind: 'runway.hetzner-fleet-plan/v1',
    status: errors.length ? 'invalid_draft' : 'draft',
    mode: 'read_only',
    proposal: {hosting: 'hetzner', nodeMesh: 'tailscale', currentScheduler: 'forgegraph', proposedScheduler: 'runway', ...draft},
    existingControl: {protocols: ['https_polling', 'websocket_hub'], compatibilityStatus: 'deployed_contract_unverified'},
    ciSources: [
      {id: 'forgejo_actions', runner: 'act_runner', inventoryStatus: 'not_connected', queueMirrorProvesCapacity: false},
      {id: 'forgegraph_native', runner: 'repository_host_jobs', inventoryStatus: 'not_connected', genericFleetQualified: false, bazelReapiQualified: false, untrustedIsolationQualified: false},
    ],
    inventory: {status: 'not_connected', observedNodeCount: null, capacityStatus: 'not_observed'},
    connectivity: {
      selectedPath: draft.transport,
      supportedDesign: draft.transport !== null && draft.transport !== 'direct-tailnet',
      tailscaleRetained: true,
      funnelRequired: false,
      optionalGateway: 'workers_vpc_service_cloudflared_https_json',
      bazelReapi: 'private_network_only',
      changesSchedulingAuthority: false,
      changesDeploymentAuthority: false,
    },
    scheduler: {scope: 'per_pool', currentOwner: 'forgegraph', nodeLeaseRequired: true, perNodeCapacityRequired: true, staleEpochRejectionRequired: true, deploymentOwnershipScope: 'separate_per_target'},
    cache: {partitionBy: ['tenant', 'repository_id', 'trust_class', 'platform', 'source_tree_digest', 'toolchain_digest'], untrustedMayWriteTrusted: false, restrictedArtifactAccess: 'explicitly_authorized_only'},
    requirements,
    designEligible: errors.length === 0 && designBlockers.length === 0,
    errors,
    designBlockers,
    transfer: {ready: false, evidenceStatus: 'not_observed', requiredPhases: FLEET_ADOPTION_PHASES.map(phase => phase.id), blockers: [...errors, ...designBlockers, ...transferBlockers]},
    dispatchEnabled: false,
    authorityTransferred: false,
    networkChanged: false,
  };
}
