# Independent reference execution

UPSTREAM.json pins the reference and the native engine's starting source. The
reference is built from a fresh archive of that exact commit with no Flightdeck
overlay:

~~~sh
python3 engine/scripts/build_reference.py --go /path/to/go1.27.4/bin/go
python3 engine/conformance/run.py \
  --engine engine/.build/bin/flightdeck-engine \
  --reference-dir engine/.build-reference
~~~

The native engine never discovers or executes this binary. Only the conformance
runner invokes it, using a separate temporary directory and local state, without
external providers. The runner checks its recorded source commit/tree and binary
digest before use. These are local build records, not signed third-party
attestations.

The comparison checks resource addresses and actions across create, no-op,
replacement, and destroy. Random resource IDs, lineage values, and timestamps
differ across isolated executions. Expectations are hand-authored in the
conformance suite; the tested implementation never rewrites them.

This reference shares evaluator and provider code with Flightdeck. Agreement
can catch integration mistakes and unintended divergence, but cannot exclude
shared upstream bugs. Independent state-transition assertions, fault injection,
and eventual real-account observations remain separate requirements. A successful
local run does not qualify production providers or complete the deprecation ledger.
