#!/usr/bin/env python3
"""Build an unmodified pinned OpenTofu executable for conformance only.
No native-engine fallback and no shared mutation targets. SPDX-License-Identifier: MIT
"""

import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

import build


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path)
    parser.add_argument("--go", default="go")
    parser.add_argument("--output", type=Path, default=build.ENGINE / ".build-reference")
    args = parser.parse_args()
    try:
        pin = build.load_pin()
        source = args.source.absolute() if args.source else build.acquire(pin, build.ENGINE / ".cache")
        entries = build.verify_source(source, pin)
        output = args.output.absolute()
        build.guard_output(output, source, build.ENGINE / "kernel")
        with build.output_lock(output):
            assembled = build.output_path(output, "source")
            with tempfile.TemporaryDirectory(prefix="reference-", dir=output) as tmp:
                stage = Path(tmp) / "source"
                stage.mkdir()
                build.extract_archive(build.git(source, "archive", "--format=tar", pin["commit"]), stage)
                if assembled.exists():
                    shutil.rmtree(assembled)
                stage.rename(assembled)
            env = build.go_environment()
            version = build.run([args.go, "version"], env=env).decode().strip()
            if version.split()[2:3] != [pin["goVersion"]]:
                raise build.BuildError(f"Expected {pin['goVersion']}, got {version}")
            binary = build.output_path(output, "bin/tofu-reference")
            subprocess.run([args.go, "build", "-o", str(binary), "./cmd/tofu"], cwd=assembled, env=env, check=True)
            subprocess.run([args.go, "mod", "verify"], cwd=assembled, env=env, check=True)
            build.verify_frozen_dependencies(assembled, pin)
            for name, entry in entries.items():
                path = assembled / name
                content = os.readlink(path).encode() if path.is_symlink() else path.read_bytes()
                if hashlib.sha1(f"blob {len(content)}\0".encode() + content).hexdigest() != entry["gitBlob"]:
                    raise build.BuildError(f"Reference source changed: {name}")
            report = {"schemaVersion": 1, "purpose": "independent-process-reference-only", "upstreamCommit": pin["commit"], "upstreamTree": pin["tree"], "overlayApplied": False, "goVersion": version, "binary": str(binary), "binarySHA256": build.sha256(binary.read_bytes()), "moduleCacheVerified": True}
            build.output_path(output, "reference-report.json").write_bytes(build.json_bytes(report))
            print(json.dumps(report, indent=2))
        return 0
    except (build.BuildError, subprocess.CalledProcessError, OSError, ValueError) as error:
        print(f"flightdeck reference build: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
