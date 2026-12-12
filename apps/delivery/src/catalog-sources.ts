/** Read-only reconciliation of a reviewed Atlas snapshot with Git provider evidence. */
import { MigrationError } from "./migration.ts";

type Row = Record<string, unknown>;
function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new MigrationError("invalid_catalog_handoff", message);
}
function row(value: unknown): Row {
  check(value && typeof value === "object" && !Array.isArray(value), "Expected an object");
  return value as Row;
}
function rows(value: unknown): Row[] {
  check(Array.isArray(value), "Expected a list");
  return value.map(row);
}
function identifier(value: unknown): string {
  check(
    typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(value),
    "Invalid identifier",
  );
  return value;
}
function label(value: unknown) {
  check(
    typeof value === "string" &&
      value.trim().length > 0 &&
      value.length <= 256 &&
      !/[\x00-\x1f]/.test(value),
    "Invalid catalog title",
  );
  return value;
}
function path(value: unknown): string {
  check(typeof value === "string" && value.split("/").length === 2, "Expected owner/repository");
  value.split("/").forEach(identifier);
  return value;
}
function ref(value: unknown, kind: string) {
  const prefix = kind + ":gmacko/";
  check(typeof value === "string" && value.startsWith(prefix), "Wrong catalog namespace or kind");
  identifier(value.slice(prefix.length));
  return value;
}
function branch(value: unknown) {
  check(
    typeof value === "string" &&
      value
        .split("/")
        .every(
          (s) =>
            /^[\w-][\w.-]*$/.test(s) &&
            !s.endsWith(".lock") &&
            !s.endsWith(".") &&
            !s.includes(".."),
        ) &&
      !value.startsWith("-"),
    "Invalid Git branch",
  );
  return value;
}
function commit(value: unknown) {
  check(
    typeof value === "string" && /^[0-9a-f]{40}$/.test(value) && !/^0+$/.test(value),
    "Expected a full commit ID",
  );
  return value;
}
function unique(set: Set<string>, value: string) {
  check(!set.has(value), "Duplicate identity " + value);
  set.add(value);
  return value;
}

export type RepositoryEvidence = {
  repositoryId: string;
  catalogRef: string;
  provider: "forgejo" | "source";
  origin: string;
  nativeId: string;
  path: string;
  defaultBranch: string;
  head: string | null;
};
type Snapshot = {
  workspaceId: string;
  sourceWorkspaceId: string;
  sha256: string;
  forgejoOrigin: string;
};
function origin(value: string) {
  const parsed = new URL(value);
  check(parsed.protocol === "https:" && value === parsed.origin, "Expected a trusted HTTPS origin");
  return value;
}
export async function previewCatalogSources(raw: string, expected: Snapshot, inventory: unknown) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw));
  const hash = Array.from(new Uint8Array(bytes), (n) => n.toString(16).padStart(2, "0")).join("");
  check(hash === expected.sha256, "Snapshot differs from the reviewed handoff");
  const catalog = row(JSON.parse(raw));
  check(
    catalog.format === "atlas-runway-preview-v1" &&
      catalog.atlas === "https://atlas.gmac.io" &&
      catalog.workspaceId === identifier(expected.workspaceId) &&
      catalog.sourceWorkspaceId === identifier(expected.sourceWorkspaceId) &&
      catalog.executionEnabled === false,
    "Wrong Atlas workspace, format or execution mode",
  );
  const host = origin(expected.forgejoOrigin);
  const providers = new Map<string, Row>();
  const nativeIds = new Set<string>();
  for (const repo of rows(inventory)) {
    const name = path(repo.full_name);
    check(
      repo.html_url === host + "/" + name && !providers.has(name.toLowerCase()),
      "Ambiguous Forgejo repository or wrong host",
    );
    check(
      typeof repo.id === "number" && Number.isSafeInteger(repo.id) && repo.id > 0,
      "Invalid Forgejo ID",
    );
    unique(nativeIds, String(repo.id));
    providers.set(name.toLowerCase(), repo);
  }
  const systems = new Set<string>(),
    claims = new Set<string>(),
    ids = new Set<string>(),
    domains = new Set<string>();
  const products = rows(catalog.products).map((p) => {
    unique(ids, identifier(p.id));
    unique(domains, ref(p.domain, "domain"));
    const entries = rows(p.systems);
    check(entries.length, "Missing product System");
    const members = entries.map((s) => {
      const system = unique(systems, ref(s.ref, "system"));
      const projectId = s.projectId === null ? null : unique(claims, identifier(s.projectId));
      return {
        ref: system,
        projectId,
        projectName: s.projectName == null ? null : label(s.projectName),
      };
    });
    return {
      id: identifier(p.id),
      name: p.name === undefined ? ref(p.domain, "domain") : label(p.name),
      domain: ref(p.domain, "domain"),
      systems: members,
    };
  });
  const repoIds = new Set<string>(),
    paths = new Set<string>();
  const repositories = rows(catalog.repositories).map((item) => {
    const repositoryId = unique(repoIds, identifier(item.id));
    const catalogRef = ref(item.ref, "resource");
    check(catalogRef === "resource:gmacko/repo-" + repositoryId, "Wrong repository reference");
    const system = ref(item.system, "system");
    check(systems.has(system), "Unknown repository System");
    const legacyPath = path(item.path);
    const repo = providers.get(unique(paths, legacyPath.toLowerCase()));
    const requestedBranch = branch(item.defaultBranch);
    const blockers: string[] = [];
    let candidate: RepositoryEvidence | null = null;
    if (!repo) blockers.push("not-visible");
    else {
      if (repo.archived !== false) blockers.push("archived-or-unknown");
      if (repo.mirror !== false) blockers.push("mirror-or-unknown");
      if (repo.empty !== false) blockers.push("empty-or-unknown");
      if (repo.push !== true) blockers.push("write-access-unconfirmed");
      if (repo.default_branch !== requestedBranch) blockers.push("branch-drift");
      if (!repo.head) blockers.push("missing-head");
      candidate = {
        repositoryId,
        catalogRef,
        provider: "forgejo",
        origin: host,
        nativeId: String(repo.id),
        path: path(repo.full_name),
        defaultBranch: branch(repo.default_branch),
        head: repo.head ? commit(repo.head) : null,
      };
    }
    return {
      repositoryId,
      catalogRef,
      legacyPath,
      system,
      requestedBranch,
      candidate,
      blockers,
      authority: "unverified" as const,
    };
  });
  const refs = new Set<string>();
  const components = rows(catalog.components).map((item) => {
    const component = unique(refs, ref(item.ref, "component"));
    const system = ref(item.system, "system");
    check(systems.has(system), "Unknown System");
    const repositoryId = item.repositoryId === null ? null : identifier(item.repositoryId);
    check(!repositoryId || repoIds.has(repositoryId), "Unknown repository");
    return { id: unique(ids, identifier(item.id)), component, system, repositoryId };
  });
  const scripts = new Map<string, number>();
  const services = new Map<string, number>();
  const workloads = rows(catalog.workloads).map((item) => {
    const id = unique(ids, identifier(item.id));
    const component = ref(item.component, "component");
    const system = ref(item.system, "system");
    check(
      item.ref === "resource:gmacko/target-" + id && refs.has(component) && systems.has(system),
      "Broken workload reference",
    );
    const type = identifier(item.type);
    check(
      ["cloudflare-workers", "forgegraph-node", "jobs-only", "schedule"].includes(type),
      "Unknown workload",
    );
    const script =
      type === "cloudflare-workers" && item.script !== null ? identifier(item.script) : null;
    if (script) scripts.set(script, (scripts.get(script) ?? 0) + 1);
    const node =
      type === "forgegraph-node" && item.executionNodeId !== null
        ? identifier(item.executionNodeId)
        : null;
    const service =
      type === "forgegraph-node" && item.service !== null ? identifier(item.service) : null;
    const hostService = node && service ? node + "/" + service : null;
    if (hostService) services.set(hostService, (services.get(hostService) ?? 0) + 1);
    if (type === "schedule")
      check(
        typeof item.active === "boolean" &&
          typeof item.schedule === "string" &&
          item.schedule.length <= 256,
        "Invalid schedule",
      );
    return {
      id,
      component,
      system,
      ref: ref(item.ref, "resource"),
      name: item.name === undefined ? id : label(item.name),
      stageId: identifier(item.stageId),
      stage: identifier(item.stage),
      type,
      script,
      hostService,
      sharedServiceHint: item.sharedServiceHint === true,
      ...(type === "schedule" ? { active: item.active, schedule: item.schedule } : {}),
    };
  });
  return {
    format: "runway-source-preview-v1",
    workspaceId: expected.workspaceId,
    sourceWorkspaceId: expected.sourceWorkspaceId,
    catalogSha256: hash,
    executionEnabled: false,
    writerTransfer: false,
    products,
    repositories,
    components,
    workloads: workloads.map((w) => ({
      ...w,
      needsHostReview:
        w.type === "forgegraph-node" &&
        (w.sharedServiceHint || !w.hostService || services.get(w.hostService)! > 1),
      needsScriptReview:
        w.type === "cloudflare-workers" && (!w.script || scripts.get(w.script)! > 1),
    })),
  };
}

/** Keep the existing binding until independent refs, review and check receipts exist. */
export function compareSourceCandidate(
  current: RepositoryEvidence,
  next: RepositoryEvidence,
  trustedSourceOrigin: string,
) {
  check(
    current.provider === "forgejo" &&
      next.provider === "source" &&
      next.origin === origin(trustedSourceOrigin),
    "Wrong provider",
  );
  check(
    identifier(current.repositoryId) === next.repositoryId &&
      current.catalogRef === "resource:gmacko/repo-" + current.repositoryId &&
      current.catalogRef === next.catalogRef,
    "Cannot change catalog identity",
  );
  check(
    branch(current.defaultBranch) === next.defaultBranch && commit(current.head) === next.head,
    "Default ref mismatch",
  );
  return {
    repositoryId: current.repositoryId,
    catalogRef: current.catalogRef,
    sourceId: identifier(next.nativeId),
    path: path(next.path),
    executionEnabled: false,
    writerTransfer: false,
  };
}
