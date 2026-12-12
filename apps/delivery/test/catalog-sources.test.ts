import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { previewCatalogSources, compareSourceCandidate } from "../src/catalog-sources.ts";

const host = "https://git.example.test";
const system = "system:gmacko/weather",
  component = "component:gmacko/site";
function fixture() {
  const catalog = {
    format: "atlas-runway-preview-v1",
    atlas: "https://atlas.gmac.io",
    workspaceId: "org",
    sourceWorkspaceId: "legacy",
    executionEnabled: false,
    products: [
      {
        id: "project",
        domain: "domain:gmacko/weather",
        systems: [{ ref: system, projectId: "backlog" }],
      },
    ],
    repositories: [
      {
        id: "a",
        system,
        ref: "resource:gmacko/repo-a",
        path: "example/site",
        defaultBranch: "main",
      },
    ],
    components: [{ id: "web", ref: component, system, repositoryId: "a" }],
    workloads: ["one", "two"].map((id) => ({
      id,
      ref: "resource:gmacko/target-" + id,
      system,
      component,
      stageId: "stage",
      stage: "production",
      type: "cloudflare-workers",
      script: "site",
    })),
  };
  const repo = {
    full_name: "example/Site",
    html_url: host + "/example/Site",
    id: 12,
    default_branch: "main",
    head: "a".repeat(40),
    archived: false,
    mirror: false,
    empty: false,
    push: true,
  };
  const raw = JSON.stringify(catalog);
  const expected = {
    workspaceId: "org",
    sourceWorkspaceId: "legacy",
    sha256: createHash("sha256").update(raw).digest("hex"),
    forgejoOrigin: host,
  };
  return { raw, expected, repo };
}
test("reconciles the canonical path, preserves aliases and never promotes a candidate", async () => {
  const { raw, expected, repo } = fixture();
  const result = await previewCatalogSources(raw, expected, [repo]);
  assert.equal(result.executionEnabled, false);
  assert.equal(result.writerTransfer, false);
  assert.equal(result.repositories[0]?.authority, "unverified");
  assert.deepEqual(
    result.workloads.map((w) => w.needsScriptReview),
    [true, true],
  );
  const current = result.repositories[0]!.candidate!;
  assert.equal(current.path, "example/Site");
  const next = {
    ...current,
    provider: "source" as const,
    nativeId: "new",
    origin: "https://source.example.test",
    path: "division/new-site",
  };
  assert.equal(compareSourceCandidate(current, next, next.origin).writerTransfer, false);
  assert.throws(() =>
    compareSourceCandidate(current, { ...next, head: "b".repeat(40) }, next.origin),
  );
  assert.throws(() =>
    compareSourceCandidate(current, { ...next, repositoryId: "other" }, next.origin),
  );
  assert.throws(() => compareSourceCandidate(current, next, host));
});
test("reports missing, archived, empty, mirror and branch drift", async () => {
  const { raw, expected, repo } = fixture();
  assert.deepEqual((await previewCatalogSources(raw, expected, [])).repositories[0]?.blockers, [
    "not-visible",
  ]);
  const result = await previewCatalogSources(raw, expected, [
    {
      ...repo,
      archived: true,
      mirror: true,
      empty: true,
      push: false,
      head: null,
      default_branch: "other",
    },
  ]);
  assert.equal(result.repositories[0]?.blockers.length, 6);
});
test("rejects tampering, wrong workspace, injected paths, duplicate records and wrong host", async () => {
  const { raw, expected, repo } = fixture();
  await assert.rejects(previewCatalogSources(raw + " ", expected, [repo]));
  await assert.rejects(previewCatalogSources(raw, { ...expected, workspaceId: "other" }, [repo]));
  await assert.rejects(previewCatalogSources(raw, expected, [repo, repo]));
  for (const patch of [
    { full_name: "../site" },
    { html_url: "https://elsewhere.test/example/Site" },
    { default_branch: "main/../other" },
    { head: "main" },
  ]) {
    await assert.rejects(previewCatalogSources(raw, expected, [{ ...repo, ...patch }]));
  }
});
test("keeps schedules and repeated host services separate", async () => {
  const { raw, expected, repo } = fixture();
  const catalog = JSON.parse(raw);
  catalog.workloads = catalog.workloads.map((w: Record<string, unknown>) => ({
    ...w,
    type: "forgegraph-node",
    executionNodeId: "host",
    service: "example.service",
  }));
  catalog.workloads.push({
    ...catalog.workloads[0],
    id: "job",
    ref: "resource:gmacko/target-job",
    type: "schedule",
    active: true,
    schedule: "0 * * * *",
  });
  const snapshot = JSON.stringify(catalog);
  const result = await previewCatalogSources(
    snapshot,
    { ...expected, sha256: createHash("sha256").update(snapshot).digest("hex") },
    [repo],
  );
  assert.deepEqual(
    result.workloads.map((w) => w.needsHostReview),
    [true, true, false],
  );
  assert.equal(result.workloads[2]?.schedule, "0 * * * *");
});
