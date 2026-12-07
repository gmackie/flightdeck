# Native engine conformance

Run the build and conformance suite from the repository root:

~~~sh
python3 -m unittest discover -s engine/scripts -p 'test_*.py' -v
python3 engine/scripts/build.py --go /path/to/go1.27.4/bin/go --test
python3 engine/scripts/build_reference.py --go /path/to/go1.27.4/bin/go
python3 engine/conformance/run.py --reference-dir engine/.build-reference
~~~

The source builder accepts a clean checkout of the exact pin through
--source /path/to/opentofu. Without it, the builder fetches the immutable commit
into an ignored cache. Neither path uses a moving branch or release tag.
Dependencies are frozen; compiler parallelism and heap targets are bounded.

The black-box runner exercises real native CLI calls, real HCL evaluation and
built-in resource state, authenticated encrypted artifacts, state advancement,
clearance subjects, and event/value separation. It checks:

- Create, dependency propagation, no-op, create-before-destroy replacement, and destroy.
- Missing clearance, wrong-plan clearance, stale state, and altered artifact refusal.
- Encrypted resource values and summaries/events that omit those values.
- External providers, provisioners, backend blocks, and remote-state data sources refused.
- Qualified filesystem functions and dynamic templates refused while a real private
  file exists outside the candidate configuration.
- The same lifecycle actions against a separately built, unmodified reference.

The runner writes a machine-readable report with the native binary hash,
reference identity, individual results, and productionQualified set to false.
A failure remains a failure; no snapshots are updated automatically. All mutation
targets are temporary local state and are deleted after each scenario.

The Python build tests cover source/tree/dependency pin mismatches, modified and
untracked upstream inputs, overlay and archive traversal, symlinks, unmanaged
output directories, deterministic source archives, output locking, and bounded
compiler settings. Native Go tests cover deeper state and execution behavior.

These checks do not establish a multi-tenant sandbox, external-provider fencing,
Cloudflare state authority, provider API correctness, or production qualification.
HCL can still allocate substantial work; managed jobs need process/container
isolation and enforced resource budgets.
