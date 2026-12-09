#!/usr/bin/env python3
"""Assemble and build Flightdeck's native engine from an immutable source pin.

The native executable directly links the stable core. No upstream CLI is
invoked at runtime. SPDX-License-Identifier: MIT
"""

from __future__ import annotations

import argparse
import contextlib
import fcntl
import gzip
import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import posixpath
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile


ENGINE = Path(__file__).resolve().parents[1]
OWNER_MARKER = "flightdeck-native-engine-build-v1\n"


class BuildError(Exception):
    pass


def run(args, *, cwd=None, env=None):
    result = subprocess.run(args, cwd=cwd, env=env, capture_output=True, check=False)
    if result.returncode:
        raise BuildError(
            f"{args[0]} {args[1] if len(args) > 1 else ''} failed "
            f"({result.returncode}):\n{result.stderr.decode(errors='replace')}"
        )
    return result.stdout


def git(source, *args):
    env = os.environ.copy()
    env["GIT_NO_REPLACE_OBJECTS"] = "1"
    return run(["git", "-C", str(source), *args], env=env)


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def json_bytes(value):
    return (json.dumps(value, indent=2, sort_keys=True) + "\n").encode()


def load_pin(path=ENGINE / "UPSTREAM.json"):
    pin = json.loads(path.read_text())
    if pin.get("schemaVersion") != 1:
        raise BuildError("Unsupported upstream manifest schema")
    for field in ("commit", "tree"):
        if not re.fullmatch(r"[0-9a-f]{40}", pin.get(field, "")):
            raise BuildError(f"Invalid pinned {field}")
    if pin.get("repository") != "https://github.com/opentofu/opentofu.git":
        raise BuildError("Source acquisition is restricted to the named OpenTofu repository")
    if pin.get("module") != "github.com/opentofu/opentofu":
        raise BuildError("Unexpected upstream Go module")
    if pin.get("overlayRoots") != ["cmd/flightdeck-engine", "flightdeck"]:
        raise BuildError("Unexpected source-overlay allowlist")
    if pin.get("experimentalRuntime") is not False or pin.get("automaticFallback") is not False:
        raise BuildError("Experimental runtime and executable fallback must remain disabled")
    if set(pin.get("files", {})) != {"go.mod", "go.sum", "LICENSE"}:
        raise BuildError("The dependency and license pins must all be present")
    if not re.fullmatch(r"go1\.\d+\.\d+", pin.get("goVersion", "")):
        raise BuildError("An exact Go patch version is required")
    for name, digest in pin["files"].items():
        if not re.fullmatch(r"[0-9a-f]{64}", digest):
            raise BuildError(f"Invalid digest pin for {name}")
    return pin


def acquire(pin, cache):
    if cache.is_symlink():
        raise BuildError("Source cache must not be a symlink")
    cache.mkdir(parents=True, exist_ok=True)
    source = cache / pin["commit"]
    if source.is_symlink():
        raise BuildError("Cached source must not be a symlink")
    if not source.exists():
        with tempfile.TemporaryDirectory(prefix="acquire-", dir=cache) as tmp:
            checkout = Path(tmp) / "checkout"
            run(["git", "init", "--quiet", str(checkout)])
            git(checkout, "remote", "add", "origin", pin["repository"])
            git(checkout, "fetch", "--quiet", "--depth=1", "origin", pin["commit"])
            git(checkout, "-c", "advice.detachedHead=false", "checkout", "--quiet", pin["commit"])
            checkout.rename(source)
    return source


def source_entries(source, commit):
    entries = {}
    for record in git(source, "ls-tree", "-rz", "--full-tree", commit).split(b"\0"):
        if not record:
            continue
        metadata, path = record.split(b"\t", 1)
        mode, kind, blob = metadata.decode().split()
        name = path.decode("utf-8")
        if kind != "blob" or mode not in {"100644", "100755", "120000"}:
            raise BuildError(f"Unsupported upstream tree entry: {name}")
        entries[name] = {"gitBlob": blob, "mode": mode, "origin": "upstream", "license": "retained-upstream-notices"}
    return entries


def verify_source(source, pin):
    if source.is_symlink():
        raise BuildError("Source checkout must not be a symlink")
    if git(source, "rev-parse", "HEAD").decode().strip() != pin["commit"]:
        raise BuildError("Source HEAD does not equal the pinned commit")
    if git(source, "rev-parse", "HEAD^{tree}").decode().strip() != pin["tree"]:
        raise BuildError("Pinned source tree mismatch")
    if git(source, "status", "--porcelain=v1", "--untracked-files=all"):
        raise BuildError("Source checkout is dirty; tracked and untracked changes are refused")
    for name, expected in pin["files"].items():
        if sha256(git(source, "show", f"{pin['commit']}:{name}")) != expected:
            raise BuildError(f"Pinned upstream {name} digest mismatch")
    return source_entries(source, pin["commit"])


def safe_name(name):
    path = PurePosixPath(name)
    if not name or "\\" in name or path.is_absolute() or ".." in path.parts:
        raise BuildError(f"Unsafe archive path: {name}")
    return str(path)


def extract_archive(data, destination):
    """Preserve confined upstream symlinks without trusting tar extraction."""
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:") as archive:
        members = archive.getmembers()
        seen, symlinks = set(), set()
        for member in members:
            name = safe_name(member.name)
            if name in seen:
                raise BuildError(f"Duplicate archive entry: {name}")
            seen.add(name)
            if member.issym():
                target = member.linkname
                resolved = posixpath.normpath(posixpath.join(posixpath.dirname(name), target))
                if target.startswith("/") or "\\" in target or resolved == ".." or resolved.startswith("../"):
                    raise BuildError(f"Archive symlink escapes source root: {name}")
                symlinks.add(name)
            elif not (member.isfile() or member.isdir()):
                raise BuildError(f"Unsupported archive entry: {name}")
        for member in members:
            name = safe_name(member.name)
            if any(str(parent) in symlinks for parent in PurePosixPath(name).parents):
                raise BuildError(f"Archive entry traverses symlink: {name}")
            target = destination / name
            if member.isdir():
                target.mkdir(parents=True, exist_ok=True)
            elif member.issym():
                target.parent.mkdir(parents=True, exist_ok=True)
                target.symlink_to(member.linkname)
            else:
                target.parent.mkdir(parents=True, exist_ok=True)
                with archive.extractfile(member) as content:
                    target.write_bytes(content.read())
                target.chmod(0o755 if member.mode & 0o111 else 0o644)


def overlay_files(overlay, pin, upstream):
    if not overlay.is_dir() or overlay.is_symlink():
        raise BuildError("Flightdeck source overlay is missing or is a symlink")
    files = []
    for directory, directories, filenames in os.walk(overlay, followlinks=False):
        for name in directories + filenames:
            path = Path(directory) / name
            relative = path.relative_to(overlay).as_posix()
            if path.is_symlink():
                raise BuildError(f"Source overlay symlinks are refused: {relative}")
            if not path.is_dir() and not path.is_file():
                raise BuildError(f"Source overlay contains a special file: {relative}")
        for name in filenames:
            path = Path(directory) / name
            relative = path.relative_to(overlay).as_posix()
            if not any(relative.startswith(root + "/") for root in pin["overlayRoots"]):
                raise BuildError(f"Source overlay path is not allowed: {relative}")
            if relative in upstream:
                raise BuildError(f"Overlay would overwrite pinned upstream source: {relative}")
            if path.name in {"go.mod", "go.sum", "go.work", "go.work.sum"}:
                raise BuildError("Overlay must not change dependency resolution")
            files.append(path)
    if not files:
        raise BuildError("Flightdeck source overlay is empty")
    return sorted(files)


def guard_output(output, source, overlay):
    if output.is_symlink():
        raise BuildError("Build output must not be a symlink")
    actual = output.resolve()
    for protected in [source.resolve(), overlay.resolve()]:
        if actual == protected or actual in protected.parents or protected in actual.parents:
            raise BuildError("Build output must not contain or be inside input source")
    output.mkdir(parents=True, exist_ok=True)
    marker = output / ".flightdeck-owned"
    if marker.exists() or marker.is_symlink():
        if marker.is_symlink() or marker.read_text() != OWNER_MARKER:
            raise BuildError("Build output ownership marker is invalid")
    elif any(output.iterdir()):
        raise BuildError("Refusing to replace a nonempty, unmanaged build directory")
    else:
        marker.write_text(OWNER_MARKER)


def output_path(output, relative):
    path = output / relative
    current = path
    while current != output:
        if current.is_symlink():
            raise BuildError(f"Build output contains a symlink: {relative}")
        current = current.parent
    path.parent.mkdir(parents=True, exist_ok=True)
    return path


@contextlib.contextmanager
def output_lock(output):
    lock = output_path(output, ".flightdeck-build.lock")
    with lock.open("a") as handle:
        try:
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise BuildError("Another build is using this output directory")
        try:
            yield
        finally:
            fcntl.flock(handle, fcntl.LOCK_UN)


def assemble(source, overlay, output, pin):
    entries = verify_source(source, pin)
    additions = overlay_files(overlay, pin, entries)
    guard_output(output, source, overlay)
    assembled = output_path(output, "source")
    with tempfile.TemporaryDirectory(prefix="assemble-", dir=output) as tmp:
        stage = Path(tmp) / "source"
        stage.mkdir()
        extract_archive(git(source, "archive", "--format=tar", pin["commit"]), stage)
        for path in additions:
            relative = path.relative_to(overlay).as_posix()
            destination = stage / relative
            destination.parent.mkdir(parents=True, exist_ok=True)
            destination.write_bytes(path.read_bytes())
            executable = bool(path.stat().st_mode & 0o111)
            destination.chmod(0o755 if executable else 0o644)
            entries[relative] = {"mode": "100755" if executable else "100644", "origin": "flightdeck-overlay", "license": "MPL-2.0"}
        for name, entry in entries.items():
            path = stage / name
            content = os.readlink(path).encode() if path.is_symlink() else path.read_bytes()
            if entry["origin"] == "upstream":
                blob = hashlib.sha1(f"blob {len(content)}\0".encode() + content).hexdigest()
                if blob != entry["gitBlob"]:
                    raise BuildError(f"Archived upstream blob mismatch: {name}")
            entry["sha256"] = sha256(content)
        manifest = {"schemaVersion": 1, "upstream": pin, "assembly": "verified-git-archive-plus-add-only-overlay", "nativeExecutableUsesUpstreamCLI": False, "files": {name: entries[name] for name in sorted(entries)}}
        manifest_bytes = json_bytes(manifest)
        (stage / "FLIGHTDECK-SOURCE-MANIFEST.json").write_bytes(manifest_bytes)
        if assembled.exists():
            shutil.rmtree(assembled)
        stage.rename(assembled)
        output_path(output, "source-manifest.json").write_bytes(manifest_bytes)
    return assembled, manifest


def corresponding_source(source, destination, prefix="flightdeck-engine-source"):
    """Deterministic gzip/tar; include original symlink bytes and license files."""
    with destination.open("wb") as raw:
        with gzip.GzipFile(filename="", mode="wb", fileobj=raw, mtime=0) as compressed:
            with tarfile.open(fileobj=compressed, mode="w|", format=tarfile.PAX_FORMAT) as archive:
                for path in sorted(source.rglob("*")):
                    info = archive.gettarinfo(str(path), arcname=prefix + "/" + path.relative_to(source).as_posix())
                    info.uid = info.gid = 0
                    info.uname = info.gname = ""
                    info.mtime = 0
                    info.pax_headers = {}
                    if info.isfile():
                        with path.open("rb") as content:
                            archive.addfile(info, content)
                    else:
                        archive.addfile(info)


def verify_frozen_dependencies(source, pin):
    for name in ("go.mod", "go.sum"):
        if sha256((source / name).read_bytes()) != pin["files"][name]:
            raise BuildError(f"Build changed frozen dependency file {name}")


def go_environment():
    env = os.environ.copy()
    env["TMPDIR"] = str(Path(tempfile.gettempdir()).resolve())
    env.update({"GOTOOLCHAIN": "local", "GOWORK": "off", "GOENV": "off", "CGO_ENABLED": "0", "GOMAXPROCS": "2", "GOMEMLIMIT": "768MiB", "GOFLAGS": "-mod=readonly -trimpath -buildvcs=false -p=1"})
    for key in list(env):
        if key.startswith(("TOFU_", "TF_")):
            del env[key]
    return env


def collect_notices(source, output, go, env, target):
    """Collect the exact linked modules' root legal notices; refuse missing ones."""
    data = run([go, "list", "-deps", "-json", target], cwd=source, env=env).decode()
    decoder, offset, modules = json.JSONDecoder(), 0, {}
    while offset < len(data):
        while offset < len(data) and data[offset].isspace():
            offset += 1
        if offset == len(data):
            break
        package, offset = decoder.raw_decode(data, offset)
        module = package.get("Module")
        if module and not module.get("Main"):
            resolved = module.get("Replace", module)
            key = f"{resolved['Path']}@{resolved.get('Version', 'local')}"
            modules[key] = resolved
    notices = output_path(output, "third-party-notices")
    if notices.exists():
        shutil.rmtree(notices)
    notices.mkdir()
    index, missing = [], []
    for key, module in sorted(modules.items()):
        directory = Path(module["Dir"])
        legal = sorted(path for path in directory.iterdir() if path.is_file() and not path.is_symlink() and path.name.lower().startswith(("license", "licence", "notice", "copying", "copyright")))
        if not legal:
            missing.append(key)
            continue
        folder = re.sub(r"[^A-Za-z0-9._-]", "_", key)[:120] + "-" + sha256(key.encode())[:12]
        destination = notices / folder
        destination.mkdir()
        files = []
        for path in legal:
            shutil.copyfile(path, destination / path.name)
            files.append({"file": path.name, "sha256": sha256(path.read_bytes())})
        index.append({"module": module["Path"], "version": module.get("Version"), "directory": folder, "files": files})
    goroot = Path(run([go, "env", "GOROOT"], env=env).decode().strip())
    (notices / "Go").mkdir()
    for name in ("LICENSE", "PATENTS"):
        if (goroot / name).is_file():
            shutil.copyfile(goroot / name, notices / "Go" / name)
    (notices / "manifest.json").write_bytes(json_bytes({"modules": index, "missingNotices": missing}))
    if missing:
        raise BuildError("Linked modules lack root legal notices; review before binary distribution: " + ", ".join(missing))
    archive = output_path(output, "third-party-notices.tar.gz")
    corresponding_source(notices, archive, "third-party-notices")
    return len(index)


def build(source, output, pin, go, test):
    env = go_environment()
    version = run([go, "version"], env=env).decode().strip()
    if version.split()[2:3] != [pin["goVersion"]]:
        raise BuildError(f"Expected {pin['goVersion']}, got {version}")
    manifest_digest = sha256((output / "source-manifest.json").read_bytes())
    binary = output_path(output, "bin/runway-engine")
    flags = f"-X main.sourceManifestSHA256={manifest_digest} -X main.upstreamCommit={pin['commit']}"
    subprocess.run([go, "build", "-ldflags", flags, "-o", str(binary), pin["nativeEntryPoint"]], cwd=source, env=env, check=True)
    subprocess.run([go, "mod", "verify"], cwd=source, env=env, check=True)
    verify_frozen_dependencies(source, pin)
    tested = []
    if test:
        tested = ["./flightdeck/...", "./cmd/flightdeck-engine/...", "./internal/plans/planfile", "./internal/states/statefile"]
        subprocess.run([go, "test", "-count=1", *tested], cwd=source, env=env, check=True)
        verify_frozen_dependencies(source, pin)
    notice_count = collect_notices(source, output, go, env, pin["nativeEntryPoint"])
    verify_frozen_dependencies(source, pin)
    output_path(output, "build-info.txt").write_bytes(run([go, "version", "-m", str(binary)], env=env))
    report = {"schemaVersion": 1, "upstreamCommit": pin["commit"], "sourceManifestSHA256": manifest_digest, "goVersion": version, "binary": str(binary), "binarySHA256": sha256(binary.read_bytes()), "moduleCacheVerified": True, "linkedModulesWithNotices": notice_count, "testPackages": tested, "productionQualified": False}
    output_path(output, "build-report.json").write_bytes(json_bytes(report))
    legacy = output_path(output, "bin/flightdeck-engine")
    legacy.unlink(missing_ok=True)
    os.link(binary, legacy)
    return report


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, help="clean git checkout at exact pin; otherwise acquire")
    parser.add_argument("--go", default="go", help="path to exact pinned Go toolchain")
    parser.add_argument("--output", type=Path, default=ENGINE / ".build", help="dedicated build directory")
    parser.add_argument("--prepare-only", action="store_true", help="assemble without running Go")
    parser.add_argument("--test", action="store_true", help="run native and selected upstream unit tests")
    args = parser.parse_args(argv)
    try:
        pin = load_pin()
        source = args.source.absolute() if args.source else acquire(pin, ENGINE / ".cache")
        output = args.output.absolute()
        guard_output(output, source, ENGINE / "kernel")
        with output_lock(output):
            assembled, _ = assemble(source, ENGINE / "kernel", output, pin)
            archive = output_path(output, "flightdeck-engine-source.tar.gz")
            corresponding_source(assembled, archive)
            report = {"source": str(assembled), "sourceManifestSHA256": sha256((output / "source-manifest.json").read_bytes()), "correspondingSource": str(archive), "correspondingSourceSHA256": sha256(archive.read_bytes())}
            if not args.prepare_only:
                report.update(build(assembled, output, pin, args.go, args.test))
            paths = [archive, output / "source-manifest.json"]
            if not args.prepare_only:
                paths += [output / "bin/runway-engine", output / "bin/flightdeck-engine", output / "build-report.json", output / "build-info.txt", output / "third-party-notices.tar.gz"]
            output_path(output, "SHA256SUMS").write_text("".join(f"{sha256(path.read_bytes())}  {path.relative_to(output).as_posix()}\n" for path in paths))
            print(json.dumps(report, indent=2))
        return 0
    except (BuildError, subprocess.CalledProcessError, OSError, ValueError, tarfile.TarError) as error:
        print(f"flightdeck build: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
