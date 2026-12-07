/* The runner implements the existing v1 port; these are not client-supplied commands. */
import {
  DomainError,
  canonical,
  digest,
  exact,
  identifier,
  sha256,
  validateSpec,
} from "../src/core.mjs";

export const RUNNER_LIMITS = Object.freeze({
  maxLeaseAheadMs: 90_000,
  maxOutputBytes: 8 * 1024 * 1024,
  maxOutputFileBytes: 4 * 1024 * 1024,
  maxOutputFiles: 64,
  maxLogBytes: 512 * 1024,
  maxBepEvents: 30_000,
  maxRequestBytes: 28 * 1024 * 1024,
  maxExportJsonBytes: 12 * 1024 * 1024,
});

export function requireRunner(condition, code, message, status = 400) {
  if (!condition) throw new DomainError(code, message, status);
}
export function integer(value, name, min = 0, max = Number.MAX_SAFE_INTEGER) {
  requireRunner(
    Number.isSafeInteger(value) && value >= min && value <= max,
    "INVALID_RUNNER_INPUT",
    `${name} is outside its supported range.`,
  );
  return value;
}
export function validateIdentity(body, leaseId) {
  identifier(leaseId, "leaseId");
  identifier(body.workspaceId, "workspaceId");
  identifier(body.attemptId, "attemptId");
  integer(body.fence, "fence", 1);
  return body;
}
export function validateLeaseExpiry(expiresAt, now) {
  integer(expiresAt, "expiresAt", 1);
  requireRunner(
    expiresAt > now && expiresAt <= now + RUNNER_LIMITS.maxLeaseAheadMs,
    "LEASE_EXPIRED",
    "An unexpired bounded runner lease is required.",
    409,
  );
}
export async function validateSubmission(body, now = Date.now()) {
  exact(
    body,
    ["workspaceId", "buildId", "attemptId", "specDigest", "spec", "snapshotHandle", "lease"],
    "runner submission",
  );
  exact(body.lease, ["id", "fence", "expiresAt"], "runner lease");
  validateIdentity({ ...body, fence: body.lease.fence }, body.lease.id);
  identifier(body.buildId, "buildId");
  validateSpec(body.spec);
  digest(body.specDigest, "specDigest");
  requireRunner(
    (await sha256(body.spec)) === body.specDigest,
    "SPEC_MISMATCH",
    "Build specification digest does not match.",
    409,
  );
  requireRunner(
    typeof body.snapshotHandle === "string" &&
      /^source-snapshot:v1:[a-f0-9]{64}$/.test(body.snapshotHandle),
    "INVALID_SNAPSHOT_HANDLE",
    "A retained immutable Source snapshot handle is required.",
  );
  validateLeaseExpiry(body.lease.expiresAt, now);
  return body;
}
export function submissionIdentity(body) {
  return { ...body, lease: { id: body.lease.id, fence: body.lease.fence } };
}
export const submissionDigest = (body) => sha256(submissionIdentity(body));
export function assertBinding(record, body, leaseId) {
  validateIdentity(body, leaseId);
  requireRunner(
    record &&
      record.leaseId === leaseId &&
      record.workspaceId === body.workspaceId &&
      record.attemptId === body.attemptId &&
      record.fence === body.fence,
    "FENCE_MISMATCH",
    "Runner lease identity or original fencing token does not match.",
    409,
  );
}
export function publicObservation(record) {
  requireRunner(
    record?.providerReference,
    "RUNNER_UNKNOWN",
    "No durable provider job identity is established.",
    503,
  );
  const response = {
    leaseId: record.leaseId,
    attemptId: record.attemptId,
    fence: record.fence,
    providerReference: record.providerReference,
    status: record.status,
  };
  for (const field of [
    "exitCode",
    "bepComplete",
    "processStopped",
    "instanceStopped",
    "manifestHandle",
    "startedAt",
    "finishedAt",
    "reason",
    "engine",
    "signal",
    "evidenceStatus",
    "exportReady",
  ])
    if (record[field] !== undefined && record[field] !== null) response[field] = record[field];
  return response;
}
export function buildArguments(spec, paths, resources = {}) {
  validateSpec(spec);
  const jobs = integer(resources.jobs ?? 2, "jobs", 1, 4);
  const heapMb = integer(resources.heapMb ?? 2048, "heapMb", 256, 8192);
  const args = [
    "--batch",
    "--ignore_all_rc_files",
    `--output_base=${paths.outputBase}`,
    `--output_user_root=${paths.outputUserRoot}`,
    `--host_jvm_args=-Xmx${heapMb}m`,
    `--host_jvm_args=-XX:ActiveProcessorCount=${jobs}`,
    spec.command,
    "--color=no",
    "--curses=no",
    "--experimental_convenience_symlinks=ignore",
    `--jobs=${jobs}`,
    `--loading_phase_threads=${jobs}`,
    `--local_test_jobs=${jobs}`,
    `--compilation_mode=${spec.options.compilationMode}`,
    `--remote_download_outputs=${spec.options.remoteDownloadOutputs}`,
    spec.options.keepGoing ? "--keep_going" : "--nokeep_going",
    `--build_event_json_file=${paths.bep}`,
    "--nobuild_event_json_file_path_conversion",
    "--remote_accept_cached=false",
    "--remote_upload_local_results=false",
  ];
  if (spec.command === "test") args.push("--cache_test_results=no");
  if (resources.repositoryCache)
    args.push(
      `--repository_cache=${resources.repositoryCache}`,
      "--repo_contents_cache=",
      "--repository_disable_download",
      "--lockfile_mode=error",
    );
  if (spec.plugins.some((plugin) => plugin.id === "profile"))
    args.push(`--profile=${paths.profile}`);
  // Internet is disabled at the Container boundary. Acquired/vendored dependencies belong in the recipe/image.
  return [...args, "--", ...spec.targets];
}
export function cleanEnvironment(paths) {
  return {
    PATH: "/usr/local/bin:/usr/bin:/bin",
    HOME: paths.home,
    TMPDIR: paths.tmp,
    LANG: "C.UTF-8",
    LC_ALL: "C.UTF-8",
    TZ: "UTC",
    USER: "build",
    LOGNAME: "build",
  };
}
export function errorResponse(error) {
  const known = Number.isInteger(error?.status) && error.status >= 400 && error.status <= 599;
  return Response.json(
    {
      error: {
        code: known ? error.code : "RUNNER_UNAVAILABLE",
        message: known ? error.message : "Runner operation could not be confirmed.",
      },
    },
    { status: known ? error.status : 503, headers: { "cache-control": "no-store" } },
  );
}
export { canonical, sha256 };
