# Native engine source and license map

The native executable is a Flightdeck build derived from OpenTofu. It is not an
unmodified OpenTofu release, is not endorsed by the OpenTofu project, and does not
invoke tofu or terraform as a runtime fallback.

| Files or component                                             | License and origin                                                                                                                                                                         |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Source assembled from UPSTREAM.json                            | Original file notices remain intact. The upstream project license is MPL-2.0, reproduced verbatim in LICENSES/OpenTofu-MPL-2.0.txt. Included third-party material retains its own notices. |
| engine/kernel/**                                               | Flightdeck additions to the derived engine, MPL-2.0. The source manifest identifies each added file and digest.                                                                            |
| engine/scripts/**, engine/conformance/**, engine documentation | Original Flightdeck tooling and documentation under the repository MIT license, except explicitly identified copied material.                                                              |
| Linked Go modules                                              | Their respective licenses. Unchanged go.mod and go.sum pin resolution; build-info.txt records linked versions and third-party-notices.tar.gz contains their root license/NOTICE files.     |
| Provider binaries                                              | Separate distributions with separate licenses and provenance. This profile admits the built-in provider only; no external provider is distributed.                                         |

The baseline is [OpenTofu v1.13.11, commit
6658f545663281227105d6de888dacedc2010bd2](https://github.com/opentofu/opentofu/tree/6658f545663281227105d6de888dacedc2010bd2).
Upstream copyright notices remain intact. A rename or agent-assisted change does
not turn covered source into MIT-licensed code. No current Terraform BSL source
is imported by this build.

## Distribution

The build produces a corresponding-source archive containing the exact pinned
upstream source plus Flightdeck additions, the source manifest, and retained
license. Distribute this archive, source-manifest.json, SHA256SUMS, build-info.txt,
and third-party-notices.tar.gz alongside the binary. CI packages them together
only after the native tests and conformance checks pass.

The notice collector enumerates actually linked module versions through Go,
copies their root license and NOTICE files, includes the Go toolchain's notices,
and refuses binary packaging when a module has no identified legal notice.
The resulting manifest is evidence for a release review, not an automated legal
opinion or a claim that every dependency uses the same license.

Source archives are deterministic for identical inputs. Digests provide integrity
comparison; they are not signatures or production qualification. The repository's
top-level MIT license continues to apply to existing original code, and does not
replace covered engine-file licenses.

## Upstream contributions

OpenTofu does not accept LLM-assisted upstream contributions. This work is
published to Flightdeck as a derived build. It does not submit patches to
OpenTofu or claim acceptance by its authors.
