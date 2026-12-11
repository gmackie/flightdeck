import assert from "node:assert/strict";
import test from "node:test";
import { fixture } from "./fixture.ts";

test("pinned Alchemy imports and cold stack construction perform no account I/O; live planning is qualification-blocked", async (t) => {
  const f = await fixture(t);
  const handle = await f.prepare();
  const originalFetch = globalThis.fetch;
  let networkCalls = 0;
  globalThis.fetch = async () => {
    networkCalls++;
    throw new Error("No network in offline adapter qualification.");
  };
  try {
    const provider = await import("../src/provider.ts");
    const stack = provider.createAlchemyStack(handle);
    assert.equal(stack.stackName, "runway");
    assert.equal(provider.PROVIDER_QUALIFICATION.qualified, false);
    await assert.rejects(provider.planWithAlchemy(handle, "executor"), {
      code: "provider_unqualified",
    });
    assert.equal(networkCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
