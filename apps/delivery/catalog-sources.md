# Forgejo source reconciliation

FLIG-55 consumes the offline Atlas ATLA-2 handoff. From apps/delivery on Node 24, run the following with private files outside Git.

```sh
umask 077
node scripts/preview-catalog.mjs "$PRIVATE/handoff.json" "$PRIVATE/pin.json" "$PRIVATE/refs.json" > "$PRIVATE/runway.json"
```

The pin has workspaceId, sourceWorkspaceId, lowercase sha256 of the exact handoff bytes and forgejoOrigin. Verify the workspace pair, reviewed snapshot digest and trusted HTTPS origin independently. A digest detects changes after review. It does not authenticate the reviewer.

Supply a paginated Forgejo repository inventory as a single array. Retain numeric id, full_name, html_url, default_branch, archived, mirror, empty and push from permissions.push. For each nonempty repository read the exact default branch through the Forgejo API and add its commit ID as head. Keep credentials and raw responses out of the files. An invisible repository remains unresolved. Case-insensitive path matching only proposes a candidate. Verify the canonical path and pin the native ID before accepting it.

## Delivery sequence

1. Keep the existing writer while comparing the provider inventory, read-only clones, refs, tags, LFS and submodules to the canonical repository. Confirm independent Forgejo availability without the legacy gateway or webhook relay. Prove backups and restore, identity permissions, branch protection, PR review, authenticated webhooks and check publication on an isolated change. A synchronized copy can report mirror=false.
2. Accept each Forgejo binding separately using the Atlas repository Resource as the stable identity. Verify the exact commit, tree and artifact provenance at the runner. Preserve external Git authorities until a reviewed writer transfer. Keep analytics and the delivery controller separate.
3. Reconcile physical accounts, scripts, host services and schedules independently. Missing or repeated names require inspection. Verify scheduler state, single execution and rollback. Pass evidence through the existing migration and ownership-transfer gates before enabling a writer. Retain the prior writer configuration for recovery.
4. Later, compare a Source candidate against the same Resource, branch and exact head. The comparison is a preliminary check. Require full ref parity, equivalent review and check evidence, trusted source bytes and a tested reverse sync. Drain writes, switch one binding, verify readback and block the old writer. On divergence, stop writes, reconcile new commits and restore the previous binding. Never allow concurrent writers.

The CLI only reads local snapshots and writes JSON to stdout. It never fetches, follows a webhook, publishes checks, copies secrets, configures a provider or schedules delivery. Re-read live state before any cutover.
