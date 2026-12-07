# Qualification observations

`local-bazel-report.json` is the unmodified report from a real Bazel 9.3.3 invocation through the Node supervisor. The test constructs an explicitly synthetic local repository identity from the checked-in public fixture. It is not a live Source acquisition, deployed image receipt, or cloud attestation. Its repeated-digit image/recipe values are fixture bindings, not deployable digests.

The report records exit 0, an uncached passing test, complete BEP, stopped processes, and nine exported files. Before copying this report, all nine retained file bodies were independently checked against their recorded size and SHA-256. The private artifact registry was not involved in this local invocation, which is why its collector status remains `collected-awaiting-registration`.

The original command paths describe the temporary execution environment. Cloudflare Container, reserved-UID, and guest-network qualification remain false. The report is local advisory evidence and has no Verify admission or release authority.

The image preparation inventory and hosted CI run are separate observations. Neither changes the historical identity of this local execution. Reproduce the real engine check using the explicit integration command in the [runner instructions](../../runner/README.md), after preparing the exact binary and dependency pins.

`local-contract-capture.json`, `local-contract-report.json`, and `local-contract-tests.junit.xml` retain the final one-pass local contract observation: 109 cases passed, with no failures or skipped cases. The local advisory identity and `accepted:false` are intentional. GitHub CI executes its own observation against its exact checkout; a later hosted receipt does not retroactively authenticate these local files.

`image-inputs.json` records the exact deterministic application layer, copied file hashes, dependency pins and intended image configuration. `local-image-summary.json` identifies the assembled Linux/amd64 image archive, validated with Crane 0.22.1. Its runtime source hashes were checked against the current worktree. The archive has not been uploaded or executed in Cloudflare. Its image digest is the local archive's manifest identity; deployment must read back the actual managed-registry identity before binding a recipe to it.
