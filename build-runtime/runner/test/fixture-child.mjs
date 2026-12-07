/* This is a subprocess lifecycle fixture, deliberately not a fake Bazel binary. */

import { spawn } from "node:child_process";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const mode = process.argv[2],
  paths = JSON.parse(process.argv[3]);
if (mode === "hold") {
  process.on("SIGTERM", () => {});
  const child = spawn("/bin/sh", ["-c", "trap '' TERM; while :; do sleep 1; done"], {
    stdio: "inherit",
  });
  await writeFile(path.join(paths.outputBase, "child.pid"), String(child.pid));
  setInterval(() => {}, 1000);
} else {
  const code = mode === "failed" ? 7 : 0;
  await writeFile(path.join(paths.outputBase, "fixture.txt"), "actual subprocess output\n");
  process.stdout.write(
    JSON.stringify({ engine: "subprocess-fixture", environment: process.env }) + "\n",
  );
  if (mode !== "missing-bep") {
    const events = [
      {
        id: { started: {} },
        started: { uuid: "subprocess-fixture" },
        children: [{ namedSet: { id: "outputs" } }, { buildFinished: {} }],
      },
      {
        id: { namedSet: { id: "outputs" } },
        namedSetOfFiles: {
          files: [
            {
              name: "fixture.txt",
              uri: pathToFileURL(path.join(paths.outputBase, "fixture.txt")).href,
            },
          ],
        },
      },
      { id: { buildFinished: {} }, finished: { exitCode: { code } }, lastMessage: true },
    ];
    await writeFile(paths.bep, events.map((event) => JSON.stringify(event)).join("\n") + "\n");
  }
  process.exitCode = code;
}
