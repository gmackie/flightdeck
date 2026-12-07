#!/usr/bin/env python3
"""Emit reviewable formatting proposals for tracked engine source, without edits.

Each changed file is one JSON record after FLIGHTDECK_FORMAT_FILE. Consumers
must check original_blob_sha against the exact candidate before applying it.
No credentials, generated state, untracked files, or upstream files are read.
SPDX-License-Identifier: MIT
"""
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[2]
SUFFIXES = {".go", ".js", ".mjs", ".css", ".html", ".json"}


def allowed_path(name):
    path = PurePosixPath(name)
    if path.is_absolute() or ".." in path.parts or "\\" in name:
        return False
    return name == "engine/UPSTREAM.json" or (
        path.parts[:2] == ("engine", "kernel") and path.suffix in SUFFIXES
    )


def checked_path(root, name):
    if not allowed_path(name):
        raise ValueError("Formatting path is outside the engine source allowlist")
    path = root / name
    cursor = path
    while cursor != root:
        if cursor.is_symlink():
            raise ValueError("Formatting source symlinks are refused")
        cursor = cursor.parent
    if not path.is_file() or path.stat().st_size > 1 << 20:
        raise ValueError("Formatting source must be a regular file at most 1 MiB")
    return path


def blob_sha(content):
    data = content.encode()
    return hashlib.sha1(f"blob {len(data)}\0".encode() + data).hexdigest()


def proposal(name, original, formatted):
    return {
        "path": name,
        "original_blob_sha": blob_sha(original),
        "formatted_blob_sha": blob_sha(formatted),
        "content": formatted,
    }


def main():
    tracked = subprocess.check_output(
        ["git", "ls-files", "-z", "--", "engine/kernel", "engine/UPSTREAM.json"],
        cwd=ROOT,
    ).decode().split("\0")
    errors = 0
    for name in sorted(path for path in tracked if path and allowed_path(path)):
        try:
            path = checked_path(ROOT, name)
            original = path.read_text()
            if path.suffix == ".go":
                command = ["gofmt"]
            else:
                # --stdin-file-path writes the processed source to stdout; it
                # does not modify the virtual path or the checkout.
                command = ["pnpm", "exec", "biome", "check", "--write", "--stdin-file-path", name]
            env = os.environ.copy()
            env.update({"NO_COLOR": "1", "TERM": "dumb"})
            result = subprocess.run(command, cwd=ROOT, env=env, input=original, capture_output=True, text=True, timeout=45)
            if result.returncode:
                raise ValueError(result.stderr[:8000] or "Formatter failed")
            if not result.stdout:
                raise ValueError("Formatter returned empty source")
            if original != result.stdout:
                print("FLIGHTDECK_FORMAT_FILE " + json.dumps(proposal(name, original, result.stdout)), flush=True)
        except (OSError, ValueError, subprocess.SubprocessError) as error:
            errors += 1
            print("FLIGHTDECK_FORMAT_ERROR " + json.dumps({"path": name, "message": str(error)}), flush=True)
    return 1 if errors else 0


if __name__ == "__main__":
    raise SystemExit(main())
