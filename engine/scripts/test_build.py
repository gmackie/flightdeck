"""Adversarial source assembly tests, independent of engine semantics.
SPDX-License-Identifier: MIT
"""

import copy
import importlib.util
import io
from pathlib import Path
import subprocess
import tarfile
import tempfile
import unittest


spec = importlib.util.spec_from_file_location("flightdeck_build", Path(__file__).with_name("build.py"))
build = importlib.util.module_from_spec(spec)
spec.loader.exec_module(build)


class BuildTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.source = self.root / "upstream"
        self.source.mkdir()
        for name, content in {"go.mod": "module github.com/opentofu/opentofu\n\ngo 1.27.4\n", "go.sum": "test dependency pins\n", "LICENSE": "test retained license\n"}.items():
            (self.source / name).write_text(content)
        self.git("init", "--quiet")
        self.git("add", ".")
        self.git("-c", "user.name=Flightdeck test", "-c", "user.email=test@example.invalid", "commit", "--quiet", "-m", "fixture")
        self.pin = copy.deepcopy(build.load_pin())
        self.pin["commit"] = self.git("rev-parse", "HEAD").strip()
        self.pin["tree"] = self.git("rev-parse", "HEAD^{tree}").strip()
        self.pin["files"] = {name: build.sha256((self.source / name).read_bytes()) for name in ("go.mod", "go.sum", "LICENSE")}
        self.overlay = self.root / "overlay"
        (self.overlay / "cmd/flightdeck-engine").mkdir(parents=True)
        (self.overlay / "cmd/flightdeck-engine/main.go").write_text("package main\nfunc main() {}\n")
        self.output = self.root / "build"

    def tearDown(self):
        self.temp.cleanup()

    def git(self, *args):
        return subprocess.check_output(["git", "-C", str(self.source), *args], text=True)

    def assemble(self):
        return build.assemble(self.source, self.overlay, self.output, self.pin)

    def test_manifest_binds_upstream_blob_and_overlay(self):
        source, manifest = self.assemble()
        self.assertEqual(manifest["upstream"]["commit"], self.pin["commit"])
        self.assertEqual(manifest["files"]["go.mod"]["gitBlob"], self.git("rev-parse", "HEAD:go.mod").strip())
        entry = manifest["files"]["cmd/flightdeck-engine/main.go"]
        self.assertEqual(entry["origin"], "flightdeck-overlay")
        self.assertEqual(entry["sha256"], build.sha256((source / "cmd/flightdeck-engine/main.go").read_bytes()))
        self.assertFalse(manifest["nativeExecutableUsesUpstreamCLI"])

    def test_wrong_commit_refused(self):
        self.pin["commit"] = "0" * 40
        with self.assertRaisesRegex(build.BuildError, "HEAD"):
            self.assemble()

    def test_wrong_tree_refused(self):
        self.pin["tree"] = "0" * 40
        with self.assertRaisesRegex(build.BuildError, "tree"):
            self.assemble()

    def test_bad_go_sum_pin_refused(self):
        self.pin["files"]["go.sum"] = "0" * 64
        with self.assertRaisesRegex(build.BuildError, "go.sum"):
            self.assemble()

    def test_dirty_tracked_source_refused(self):
        (self.source / "go.mod").write_text("changed\n")
        with self.assertRaisesRegex(build.BuildError, "dirty"):
            self.assemble()

    def test_untracked_source_refused(self):
        (self.source / "injected.go").write_text("package injected\n")
        with self.assertRaisesRegex(build.BuildError, "dirty"):
            self.assemble()

    def test_overlay_cannot_replace_pinned_source(self):
        (self.overlay / "go.mod").write_text("module attack\n")
        with self.assertRaisesRegex(build.BuildError, "not allowed"):
            self.assemble()

    def test_overlay_cannot_add_nested_module(self):
        (self.overlay / "cmd/flightdeck-engine/go.mod").write_text("module attack\n")
        with self.assertRaisesRegex(build.BuildError, "dependency"):
            self.assemble()

    def test_overlay_file_symlink_refused(self):
        (self.overlay / "cmd/flightdeck-engine/secret.go").symlink_to(self.source / "LICENSE")
        with self.assertRaisesRegex(build.BuildError, "symlink"):
            self.assemble()

    def test_overlay_directory_symlink_refused(self):
        (self.overlay / "flightdeck").symlink_to(self.source, target_is_directory=True)
        with self.assertRaisesRegex(build.BuildError, "symlink"):
            self.assemble()

    def test_unmanaged_output_never_deleted(self):
        self.output.mkdir()
        preserved = self.output / "keep.txt"
        preserved.write_text("operator data")
        with self.assertRaisesRegex(build.BuildError, "unmanaged"):
            self.assemble()
        self.assertEqual(preserved.read_text(), "operator data")

    def test_input_directory_never_deleted(self):
        self.output = self.source
        with self.assertRaisesRegex(build.BuildError, "input source"):
            self.assemble()
        self.assertTrue((self.source / "go.mod").is_file())

    def test_frozen_dependencies_verified_after_build(self):
        source, _ = self.assemble()
        (source / "go.sum").write_text("changed\n")
        with self.assertRaisesRegex(build.BuildError, "frozen"):
            build.verify_frozen_dependencies(source, self.pin)

    def test_corresponding_source_archive_reproducible(self):
        source, _ = self.assemble()
        first, second = self.root / "first.tar.gz", self.root / "second.tar.gz"
        build.corresponding_source(source, first)
        source, _ = self.assemble()
        build.corresponding_source(source, second)
        self.assertEqual(first.read_bytes(), second.read_bytes())

    def test_archive_parent_traversal_refused(self):
        self.assert_bad_archive("../outside", "file", None, "Unsafe")

    def test_archive_absolute_path_refused(self):
        self.assert_bad_archive("/outside", "file", None, "Unsafe")

    def test_archive_symlink_escape_refused(self):
        self.assert_bad_archive("link", "symlink", "../outside", "escapes")

    def test_archive_symlink_parent_refused(self):
        data = io.BytesIO()
        with tarfile.open(fileobj=data, mode="w") as archive:
            link = tarfile.TarInfo("link")
            link.type = tarfile.SYMTYPE
            link.linkname = "inside"
            archive.addfile(link)
            archive.addfile(tarfile.TarInfo("link/file"), io.BytesIO(b""))
        with self.assertRaisesRegex(build.BuildError, "traverses"):
            build.extract_archive(data.getvalue(), self.root / "extracted")

    def test_confined_upstream_symlink_preserved(self):
        data = io.BytesIO()
        with tarfile.open(fileobj=data, mode="w") as archive:
            info = tarfile.TarInfo("fixtures/expected")
            info.type = tarfile.SYMTYPE
            info.linkname = "../LICENSE"
            archive.addfile(info)
        output = self.root / "extracted"
        output.mkdir()
        build.extract_archive(data.getvalue(), output)
        self.assertEqual((output / "fixtures/expected").readlink(), Path("../LICENSE"))

    def test_symlink_output_child_refused(self):
        self.assemble()
        (self.output / "bin").symlink_to(self.source, target_is_directory=True)
        with self.assertRaisesRegex(build.BuildError, "symlink"):
            build.output_path(self.output, "bin/flightdeck-engine")

    def test_output_lock_rejects_concurrent_build(self):
        build.guard_output(self.output, self.source, self.overlay)
        with build.output_lock(self.output):
            with self.assertRaisesRegex(build.BuildError, "Another build"):
                with build.output_lock(self.output):
                    pass

    def test_compilation_is_bounded_and_cannot_opt_into_runtime(self):
        env = build.go_environment()
        self.assertEqual(env["GOMAXPROCS"], "2")
        self.assertIn("-p=1", env["GOFLAGS"])
        self.assertEqual(env["GOTOOLCHAIN"], "local")
        self.assertEqual(env["GOWORK"], "off")
        self.assertFalse(any(key.startswith(("TOFU_", "TF_")) for key in env))

    def assert_bad_archive(self, name, kind, target, message):
        data = io.BytesIO()
        with tarfile.open(fileobj=data, mode="w") as archive:
            info = tarfile.TarInfo(name)
            if kind == "symlink":
                info.type = tarfile.SYMTYPE
                info.linkname = target
            archive.addfile(info, io.BytesIO(b"") if kind == "file" else None)
        with self.assertRaisesRegex(build.BuildError, message):
            build.extract_archive(data.getvalue(), self.root / "extracted")


if __name__ == "__main__":
    unittest.main()
