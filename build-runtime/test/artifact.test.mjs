import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { ARTIFACT_LIMITS, createArtifactRegistry } from "../adapters/artifact/registry.mjs";

class RetainedObjects {
  objects = new Map();
  writes = 0;
  async put(key, value) {
    this.writes++;
    this.objects.set(key, typeof value === "string" ? Buffer.from(value) : Buffer.from(value));
  }
  async get(key) {
    const bytes = this.objects.get(key);
    return bytes
      ? { size: bytes.length, arrayBuffer: async () => new Uint8Array(bytes).buffer }
      : null;
  }
}
const h = (value) => "sha256:" + createHash("sha256").update(value).digest("hex");
const binding = {
  workspaceId: "ws_test",
  buildId: "build_1",
  attemptId: "attempt_1",
  specDigest: h("spec"),
  sourceManifestDigest: h("source"),
  recipeDigest: h("recipe"),
};
function input() {
  return {
    ...binding,
    files: [
      { path: "evidence/build-events.jsonl", kind: "bep", content: '{"lastMessage":true}\n' },
      { path: "evidence/execution.json", kind: "command", content: '{"exitCode":0}\n' },
      { path: "outputs/binary", kind: "artifact", content: "\u0000binary\u00ff" },
    ].map(({ content, ...meta }) => ({
      ...meta,
      size: Buffer.byteLength(content),
      digest: h(content),
      contentBase64: Buffer.from(content).toString("base64"),
    })),
  };
}
test("artifact stage/finalize are replayable and require all retained bytes on every read", async () => {
  const bucket = new RetainedObjects(),
    registry = createArtifactRegistry({ workspaceId: binding.workspaceId, bucket });
  const first = await registry.stage(input());
  assert.deepEqual(await registry.stage(input()), first);
  const request = { ...binding, manifestHandle: first.manifestHandle };
  const receipt = await registry.finalize(request);
  assert.deepEqual(await registry.finalize(request), receipt);
  assert.equal((await registry.read(request)).manifest.files.length, 3);
  assert.equal(receipt.artifact.sourceTreeDigest, binding.sourceManifestDigest);
  assert.equal(receipt.artifact.digest, first.manifestHandle.slice(9));
  const blob = [...bucket.objects.keys()].find((key) => key.includes("/blobs/"));
  bucket.objects.set(blob, Buffer.from("corrupted retained bytes"));
  await assert.rejects(registry.read(request), { code: "ARTIFACT_CORRUPT" });
  await assert.rejects(registry.finalize(request), { code: "ARTIFACT_CORRUPT" });
});
test("artifact admission rejects forged bindings, digests, traversal, and oversize before writing", async () => {
  const bucket = new RetainedObjects(),
    registry = createArtifactRegistry({ workspaceId: binding.workspaceId, bucket });
  for (const mutate of [
    (value) => {
      value.workspaceId = "other_workspace";
    },
    (value) => {
      value.files[0].digest = h("wrong bytes");
    },
    (value) => {
      value.files[0].path = "../secret";
    },
    (value) => {
      value.files[0].path = "界".repeat(512);
    },
    (value) => {
      value.files[0].size = ARTIFACT_LIMITS.fileBytes + 1;
    },
    (value) => {
      value.files[0].contentBase64 = "AB==";
    },
    (value) => {
      value.files[0].kind = "artifact";
    },
  ]) {
    const value = input();
    mutate(value);
    await assert.rejects(registry.stage(value));
    assert.equal(bucket.writes, 0);
  }
  const { manifestHandle } = await registry.stage(input());
  await assert.rejects(registry.finalize({ ...binding, attemptId: "attempt_2", manifestHandle }), {
    code: "ARTIFACT_BINDING_MISMATCH",
  });
  await assert.rejects(
    registry.finalize({ ...binding, recipeDigest: h("changed recipe"), manifestHandle }),
    { code: "ARTIFACT_BINDING_MISMATCH" },
  );
  assert.equal(
    [...bucket.objects.keys()].some((key) => key.includes("/registered/")),
    false,
  );
});
test("an interrupted artifact write cannot produce a registered artifact", async () => {
  const bucket = new RetainedObjects(),
    registry = createArtifactRegistry({ workspaceId: binding.workspaceId, bucket });
  const { manifestHandle } = await registry.stage(input());
  const key = [...bucket.objects.keys()].find((key) => key.includes("/blobs/"));
  bucket.objects.delete(key);
  const request = { ...binding, manifestHandle };
  await assert.rejects(registry.finalize(request), { code: "ARTIFACT_MISSING" });
  assert.equal(
    [...bucket.objects.keys()].some((name) => name.includes("/registered/")),
    false,
  );
  await registry.stage(input());
  assert.equal((await registry.finalize(request)).registered, true);
});
