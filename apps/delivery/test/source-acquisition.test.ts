import assert from "node:assert/strict";
import test from "node:test";
import {
  acquireSourceMachineSnapshot,
  SourceAcquisitionError,
  verifySourceMachineSnapshot,
} from "../src/source-acquisition.ts";

const encoder = new TextEncoder();
const digest = async (algo: "SHA-1" | "SHA-256", bytes: Uint8Array) =>
  Array.from(new Uint8Array(await crypto.subtle.digest(algo, bytes as BufferSource)), (v) =>
    v.toString(16).padStart(2, "0"),
  ).join("");
const join = (...parts: Uint8Array[]) => {
  const bytes = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return bytes;
};
const objectId = (type: string, body: Uint8Array) =>
  digest("SHA-1", join(encoder.encode(type + " " + body.length + "\0"), body));
const fromHex = (oid: string) =>
  Uint8Array.from(oid.match(/../g) ?? [], (pair) => parseInt(pair, 16));
const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const canonical = (value: unknown) =>
  JSON.stringify(value, (_key, item) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : item,
  );

async function fixture() {
  const content = [
    { path: "BUILD.bazel", content: 'exports_files(["fixture.txt"])\n' },
    { path: "MODULE.bazel", content: 'module(name = "fixture")\n' },
    { path: "fixture.txt", content: "build output is not approval\n" },
  ];
  const files = [];
  for (const file of content) {
    const bytes = encoder.encode(file.content);
    files.push({
      path: file.path,
      mode: "100644",
      oid: await objectId("blob", bytes),
      digest: "sha256:" + (await digest("SHA-256", bytes)),
      size: bytes.length,
      contentBase64: base64(bytes),
    });
  }
  const treeBody = join(
    ...files.map((file) => join(encoder.encode("100644 " + file.path + "\0"), fromHex(file.oid))),
  );
  const treeOid = await objectId("tree", treeBody);
  const manifest = files.map(({ contentBase64: _bytes, ...file }) => file);
  const manifestDigest = "sha256:" + (await digest("SHA-256", encoder.encode(canonical(manifest))));
  const commitBody = encoder.encode(
    "tree " +
      treeOid +
      "\nauthor Fixture <source@example.com> 1796940000 -0500" +
      "\ncommitter Fixture <source@example.com> 1796940000 -0500\n\nFixture\n",
  );
  const revision = await objectId("commit", commitBody);
  const expected = {
    repositoryId: "repo-machine-fixture",
    revision,
    treeOid,
    manifestDigest,
    authorityEpoch: "source-reference-v1",
  };
  const payload = {
    schemaVersion: 1,
    authority: "source.machine.snapshot.v1",
    expiresAt: Date.now() + 90000,
    snapshot: {
      ...expected,
      historyComplete: true,
      fileCount: files.length,
      totalBytes: files.reduce((n, file) => n + file.size, 0),
      commitBodyBase64: base64(commitBody),
      files,
    },
  };
  return { expected, payload };
}

test("Source machine bytes match canonical Git objects, tree, manifest, and commit", async () => {
  const { expected, payload } = await fixture();
  const result = await verifySourceMachineSnapshot(payload, expected);
  assert.equal(result.provenance, "verified-machine-source-bytes");
  assert.equal(result.dispatchAuthority, false);
  assert.equal(result.files.length, 3);
  assert.equal(result.verifiedBytes, payload.snapshot.totalBytes);
  assert.deepEqual(result.identity, expected);
});

test("Runway refuses modified source bytes, missing objects, changed authority, or expiry", async () => {
  const { expected, payload } = await fixture();
  const modified = (change: (input: typeof payload) => void) => {
    const value = structuredClone(payload);
    change(value);
    return value;
  };
  const cases = [
    modified((v) => {
      v.authority = "other";
    }),
    modified((v) => {
      v.expiresAt = Date.now() - 1;
    }),
    modified((v) => {
      v.snapshot.authorityEpoch = "revoked-epoch";
    }),
    modified((v) => {
      v.snapshot.revision = "f".repeat(40);
    }),
    modified((v) => {
      v.snapshot.treeOid = "f".repeat(40);
    }),
    modified((v) => {
      v.snapshot.manifestDigest = "sha256:" + "f".repeat(64);
    }),
    modified((v) => {
      v.snapshot.totalBytes = 10;
    }),
    modified((v) => {
      v.snapshot.fileCount = 10;
    }),
    modified((v) => {
      v.snapshot.files[0]!.mode = "100755";
    }),
    modified((v) => {
      v.snapshot.files[0]!.contentBase64 = base64(encoder.encode("bad"));
    }),
    modified((v) => {
      v.snapshot.files[0]!.path = "../escape";
    }),
    modified((v) => {
      v.snapshot.commitBodyBase64 = base64(encoder.encode("forged"));
    }),
  ];
  for (const value of cases) {
    await assert.rejects(
      verifySourceMachineSnapshot(value, expected),
      (error: unknown) => error instanceof SourceAcquisitionError,
    );
  }
});

test("Source machine consumer requires pinned service binding and independent grants", async () => {
  const { expected, payload } = await fixture();
  let reads = 0;
  const env = {
    SOURCE_ORIGIN: "https://source.internal",
    SOURCE_NATHAN_TOKEN: "app-grant",
    SOURCE_GATEKEEPER_TOKEN: "pdp-grant",
    SOURCE: {
      async fetch(req: Request) {
        reads++;
        assert.equal(req.url, "https://source.internal/api/machine/v1/acquire");
        assert.equal(req.redirect, "manual");
        assert.equal(req.headers.get("authorization"), "Bearer app-grant");
        assert.equal(req.headers.get("x-gatekeeper-authorization"), "Bearer pdp-grant");
        assert.deepEqual(await req.json(), {
          repositoryId: expected.repositoryId,
          revision: expected.revision,
          treeOid: expected.treeOid,
          manifestDigest: expected.manifestDigest,
        });
        return Response.json(payload);
      },
    },
  };
  const result = await acquireSourceMachineSnapshot(env, expected);
  assert.equal(result.verifiedBytes, payload.snapshot.totalBytes);
  assert.equal(reads, 1);
  await assert.rejects(acquireSourceMachineSnapshot({ ...env, SOURCE: undefined }, expected), {
    code: "source_not_connected",
  });
  await assert.rejects(
    acquireSourceMachineSnapshot({ ...env, SOURCE_ORIGIN: "http://source.internal" }, expected),
    { code: "source_not_connected" },
  );
  await assert.rejects(
    acquireSourceMachineSnapshot({ ...env, SOURCE_NATHAN_TOKEN: undefined }, expected),
    { code: "source_not_connected" },
  );
  assert.equal(reads, 1);
  await assert.rejects(
    acquireSourceMachineSnapshot(
      {
        ...env,
        SOURCE: {
          async fetch() {
            reads++;
            return Response.json(payload, { status: 403 });
          },
        },
      },
      expected,
    ),
    { code: "source_unavailable" },
  );
});
