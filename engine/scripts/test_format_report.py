"""Boundary checks for source-only formatting diagnostics. SPDX-License-Identifier: MIT"""
import importlib.util
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location("format_report", Path(__file__).with_name("format_report.py"))
report = importlib.util.module_from_spec(spec)
spec.loader.exec_module(report)


class FormatReportTests(unittest.TestCase):
    def test_only_owned_engine_source_is_selected(self):
        self.assertTrue(report.allowed_path("engine/kernel/flightdeck/core/core.go"))
        self.assertTrue(report.allowed_path("engine/UPSTREAM.json"))
        for path in ["engine/.build/source/internal/tofu/context.go", "engine/.cache/key", "engine/kernel/../../secret.js", "/etc/secret.js", "engine/kernel/private.sealed", "packages/schema/src/index.ts"]:
            self.assertFalse(report.allowed_path(path), path)

    def test_symlink_never_exposes_external_content(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            source = root / "engine/kernel/flightdeck"
            source.mkdir(parents=True)
            secret = root / "secret"
            secret.write_text("private")
            (source / "view.js").symlink_to(secret)
            with self.assertRaisesRegex(ValueError, "symlink"):
                report.checked_path(root, "engine/kernel/flightdeck/view.js")

    def test_proposal_binds_both_exact_blobs(self):
        value = report.proposal("engine/kernel/flightdeck/core/core.go", "package core\n", "package core\n\n")
        self.assertEqual(value["original_blob_sha"], report.blob_sha("package core\n"))
        self.assertNotEqual(value["original_blob_sha"], value["formatted_blob_sha"])
        self.assertEqual(value["content"], "package core\n\n")


if __name__ == "__main__":
    unittest.main()
