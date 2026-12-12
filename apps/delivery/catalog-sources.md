# Forgejo source reconciliation

FLIG-55 consumes the offline Atlas ATLA-2 handoff. From apps/delivery on Node 24, run the following with private files outside Git.

```sh
umask 077
node scripts/preview-catalog.mjs "$PRIVATE/handoff.json" "$PRIVATE/pin.json" "$PRIVATE/refs.json" > "$PRIVATE/runway.json"
```

The pin has workspaceId, sourceWorkspaceId, lowercase sha256 of the exact handoff bytes and forgejoOrigin. Verify the workspace pair, reviewed snapshot digest and trusted HTTPS origin independently. A digest detects changes after review. It does not authenticate the reviewer.

Supply a paginated Forgejo repository inventory as a single array. Retain numeric id, full_name, html_url, default_branch, archived, mirror, empty and push from permissions.push. For each nonempty repository read the exact default branch through the Forgejo API and add its commit ID as head. Keep credentials and raw responses out of the files. An invisible repository remains unresolved. Case-insensitive path matching only proposes a candidate. Verify the canonical path and pin the native ID before accepting it.

## Hosted inventory

The Catalog tab, REST and MCP expose the same workspace-scoped migration records. Each import binds two independently reviewed files by exact SHA-256 and preserves native product, System, project, component, stage, repository and target IDs. The import cannot change a Flight Plan, start a flight, reserve a target or transfer a writer.

1. Put the Atlas handoff in `$PRIVATE/catalog-preview/handoff.json` and its reviewed pin in `$PRIVATE/catalog-pin.json`. To refresh Forgejo evidence, use a new private directory with these inputs and a repository-read grant in `RUNWAY_FORGEJO_READ_TOKEN`. Run `node scripts/forgejo-snapshot.mjs "$PRIVATE"`. This reads only the reviewed repositories and their default branches on git.forgegraf.com. Review missing and archived paths and confirm that the identity has complete access. Only allowlisted metadata is written. The script refuses to overwrite existing files.
2. Verify `forgejo-refs.json` and `runway-catalog-pin.json` independently. The latter adds the lowercase SHA-256 of the exact Forgejo file as `forgejoSha256`. Set the Worker variable `RUNWAY_CATALOG_PIN` to this compact JSON string through the reviewed deployment configuration. It contains no credentials. The Worker selects a single active revision for its configured workspace. An unconfigured pin rejects imports and reads. A newly deployed pin returns 404 until imported. Redeploying the prior pin reselects the prior stored revision.
3. Register the Gatekeeper actions `runway.catalog.import` for designated importers and `flightdeck.read` for readers on the existing delivery resource of the intended workspace. Nathan must grant `flightdeck:write` for POST and `flightdeck:read` for GET. For online commands supply a current Nathan application token in `RUNWAY_APPLICATION_TOKEN` and the matching Gatekeeper token in `RUNWAY_PDP_TOKEN` through the protected environment. The apply command needs both scopes because it reads the result back.
4. Validate locally, apply in the qualified environment and verify through the same endpoint. Use the deployed staging origin or the production origin after release approval.

```sh
node scripts/import-catalog.mjs "$PRIVATE" "$RUNWAY_ORIGIN" --check
node scripts/import-catalog.mjs "$PRIVATE" "$RUNWAY_ORIGIN" --apply
node scripts/import-catalog.mjs "$PRIVATE" "$RUNWAY_ORIGIN" --verify
```

POST `/api/v1/workspaces/:workspaceId/migration/catalog` accepts only the two UTF-8 strings `handoff` and `forgejo` in a JSON body up to 512 KiB. The workspace Durable Object stores one immutable normalized record and receipt per pin. Replays validate the submitted input again and return the first receipt. GET on the same path and the `runway_catalog_read` MCP tool verify the stored digest and return both inventory and receipt. The CLI compares the entire stored projection with local reconciliation. Filter by names or IDs in the Catalog tab and use **Needs review** to identify incomplete references and possible shared physical destinations.

## Delivery sequence

1. Keep the existing writer while comparing the provider inventory, read-only clones, refs, tags, LFS and submodules to the canonical repository. Confirm independent Forgejo availability without the legacy gateway or webhook relay. Prove backups and restore, identity permissions, branch protection, PR review, authenticated webhooks and check publication on an isolated change. A synchronized copy can report mirror=false.
2. Accept each Forgejo binding separately using the Atlas repository Resource as the stable identity. Verify the exact commit, tree and artifact provenance at the runner. Preserve external Git authorities until a reviewed writer transfer. Keep analytics and the delivery controller separate.
3. Reconcile physical accounts, scripts, host services and schedules independently. Missing or repeated names require inspection. Verify scheduler state, single execution and rollback. Pass evidence through the existing migration and ownership-transfer gates before enabling a writer. Retain the prior writer configuration for recovery.
4. Later, compare a Source candidate against the same Resource, branch and exact head. The comparison is a preliminary check. Require full ref parity, equivalent review and check evidence, trusted source bytes and a tested reverse sync. Drain writes, switch one binding, verify readback and block the old writer. On divergence, stop writes, reconcile new commits and restore the previous binding. Never allow concurrent writers.

The preview CLI only reads local snapshots and writes JSON to stdout. It never fetches, follows a webhook, publishes checks, copies secrets, configures a provider or schedules delivery. Re-read live state before any cutover.
