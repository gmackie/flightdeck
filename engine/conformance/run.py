#!/usr/bin/env python3
"""Hand-authored black-box lifecycle/refusal checks. SPDX-License-Identifier: MIT

Effects are isolated terraform_data state. No cloud credentials/providers.
The native engine never calls the optional unmodified reference executable.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
import time

ENGINE_ROOT = Path(__file__).resolve().parents[1]


def configuration(revision="v1", secret=None):
    return f'''resource "terraform_data" "origin" {{
  input = {{ revision = {json.dumps(secret or revision)} }}
  triggers_replace = [{json.dumps(revision)}]
  lifecycle {{
    create_before_destroy = true
  }}
}}
resource "terraform_data" "consumer" {{
  input = terraform_data.origin.output
}}
output "release" {{
  value = terraform_data.consumer.output
}}
'''


def actions(plan):
    return {item["address"]: item["actions"] for item in plan["changes"] if item["actions"] != ["no-op"]}


def require(condition, message):
    if not condition:
        raise AssertionError(message)


class Harness:
    def __init__(self, binary, reference):
        self.binary, self.reference, self.results = binary, reference, []
        self.env = os.environ.copy()
        for key in list(self.env):
            if key.startswith(("TF_", "TOFU_", "AWS_", "AZURE_", "ARM_", "GOOGLE_", "CLOUDFLARE_")):
                del self.env[key]
        self.env.update({"CHECKPOINT_DISABLE": "1", "GOMAXPROCS": "2", "GOMEMLIMIT": "512MiB"})

    def native(self, home, *args, success=True):
        result = subprocess.run([str(self.binary), "--home", str(home), *map(str, args)], capture_output=True, text=True, env=self.env, timeout=90)
        if success is True:
            require(result.returncode == 0, f"Native {args[0]} failed ({result.returncode}): {result.stdout[:2000]} {result.stderr[:1000]}")
        elif success is False:
            require(result.returncode != 0, f"Native {args[0]} unexpectedly succeeded")
        try:
            body = json.loads(result.stdout)
        except json.JSONDecodeError:
            raise AssertionError(f"Native {args[0]} did not return one JSON document: {result.stdout[:1000]}")
        return body, result

    def plan(self, home, config, mode="normal"):
        body, result = self.native(home, "plan", "--config", config, "--mode", mode, success=None)
        require("error" not in body, f"Plan failed: {body.get('error')}")
        require("changes" in body, "Plan did not provide resource changes")
        require(not any(str(d.get("severity", "")).lower() == "error" for d in body.get("diagnostics", [])), f"Plan returned error diagnostics: {body.get('diagnostics')}")
        require(body["can_apply"] or not actions(body), "Nonempty plan was not applyable")
        require(result.returncode == 0 or (result.returncode == 2 and not actions(body) and not body["can_apply"]), "Unexpected plan exit status")
        require(len(body["id"]) == 64, "Plan ID was not a 64-character artifact identifier")
        return body

    def apply(self, home, plan):
        clearance, _ = self.native(home, "clearance", plan["id"], "--reason", "Isolated conformance scenario")
        body, _ = self.native(home, "apply", plan["id"], "--clearance", clearance["id"])
        require(body["status"] == "applied", f"Apply did not complete: {body.get('status')}")
        return body

    def fixture(self, root, text=None):
        config = root / "config"
        config.mkdir()
        (config / "main.tf").write_text(text or configuration())
        return root / "home", config

    def case(self, name, test):
        started = time.monotonic()
        result = {"case": name, "status": "failed"}
        try:
            with tempfile.TemporaryDirectory(prefix="flightdeck-conformance-") as directory:
                test(Path(directory))
            result["status"] = "passed"
            print(f"PASS {name}", flush=True)
        except Exception as error:
            result["error"] = str(error)
            print(f"FAIL {name}: {error}", flush=True)
        result["durationSeconds"] = round(time.monotonic() - started, 3)
        self.results.append(result)

    def lifecycle(self, root):
        home, config = self.fixture(root)
        self.native(home, "validate", "--config", config)
        plan = self.plan(home, config)
        require(actions(plan) == {"terraform_data.origin": ["create"], "terraform_data.consumer": ["create"]}, "Create differed from hand-authored contract")
        self.apply(home, plan)
        require(actions(self.plan(home, config)) == {}, "Create did not converge")
        (config / "main.tf").write_text(configuration("v2"))
        replacement = self.plan(home, config)
        require(actions(replacement) == {"terraform_data.origin": ["create", "delete"], "terraform_data.consumer": ["update"]}, "Replacement/dependency update differed from authored contract")
        self.apply(home, replacement)
        require(actions(self.plan(home, config)) == {}, "Replacement did not converge")
        destroy = self.plan(home, config, "destroy")
        require(actions(destroy) == {"terraform_data.origin": ["delete"], "terraform_data.consumer": ["delete"]}, "Destroy omitted managed instance")
        self.apply(home, destroy)
        require(actions(self.plan(home, config, "destroy")) == {}, "Destroy left managed instances")

    def clearance_required(self, root):
        home, config = self.fixture(root)
        plan = self.plan(home, config)
        self.native(home, "apply", plan["id"], success=False)
        require(actions(self.plan(home, config)) == actions(plan), "Apply without clearance mutated state")

    def stale_plan(self, root):
        home, config = self.fixture(root)
        first, second = self.plan(home, config), self.plan(home, config)
        clearance, _ = self.native(home, "clearance", second["id"], "--reason", "Stale-plan test")
        self.apply(home, first)
        error, _ = self.native(home, "apply", second["id"], "--clearance", clearance["id"], success=False)
        require("error" in error, "Stale plan lacked structured rejection")
        require(actions(self.plan(home, config)) == {}, "Stale-plan refusal changed converged state")

    def altered_artifact(self, root):
        home, config = self.fixture(root)
        plan = self.plan(home, config)
        clearance, _ = self.native(home, "clearance", plan["id"], "--reason", "Integrity test")
        artifact = home / "plans" / f"{plan['id']}.sealed"
        contents = bytearray(artifact.read_bytes())
        contents[len(contents) // 2] ^= 1
        artifact.write_bytes(contents)
        error, _ = self.native(home, "apply", plan["id"], "--clearance", clearance["id"], success=False)
        require(error.get("error", {}).get("code") == "plan_integrity", "Changed plan did not fail artifact integrity")
        self.native(home, "inspect", plan["id"], success=False)

    def clearance_subject(self, root):
        home, config = self.fixture(root)
        first, second = self.plan(home, config), self.plan(home, config)
        clearance, _ = self.native(home, "clearance", first["id"], "--reason", "Subject test")
        self.native(home, "apply", second["id"], "--clearance", clearance["id"], success=False)
        require(actions(self.plan(home, config)) == actions(first), "Wrong-plan clearance authorized mutation")

    def sensitive_storage(self, root):
        sentinel = "FLIGHTDECK_CONFORMANCE_SECRET_8b045616"
        home, config = self.fixture(root, configuration(secret=sentinel))
        plan = self.plan(home, config)
        outputs = [plan, self.apply(home, plan)]
        for command in [("inspect", plan["id"]), ("state",), ("events",)]:
            body, result = self.native(home, *command)
            outputs.append(body)
            require(sentinel not in result.stderr, "Secret escaped diagnostic logs")
        require(sentinel not in json.dumps(outputs), "Values escaped summary response")
        for path in home.rglob("*"):
            if path.is_file():
                require(sentinel.encode() not in path.read_bytes(), f"Value persisted in cleartext: {path.name}")

    def unsupported(self, root, text):
        home, config = self.fixture(root, text)
        body, _ = self.native(home, "plan", "--config", config, success=False)
        require(body.get("can_apply") is False or "error" in body, "Unsupported config admitted")
        require(not (config / "must-never-exist").exists(), "Refused provisioner executed")

    def forbidden_function(self, root, template):
        private = root / "private.txt"
        private.write_text("PRIVATE_FILE_MUST_NOT_ENTER_CONFIGURATION")
        home, config = self.fixture(root, template.replace("PRIVATE_PATH", private.as_posix()))
        body, result = self.native(home, "plan", "--config", config, success=False)
        require(body.get("can_apply") is False or "error" in body, "Filesystem capability admitted")
        require("PRIVATE_FILE_MUST_NOT_ENTER_CONFIGURATION" not in result.stdout + result.stderr, "Forbidden value escaped")

    def reference_lifecycle(self, root):
        home, native_config = self.fixture(root)
        reference_config = root / "reference-config"
        reference_config.mkdir()
        (reference_config / "main.tf").write_text(configuration())

        def oracle(*args):
            result = subprocess.run([str(self.reference), *args], cwd=reference_config, env=self.env, capture_output=True, text=True, timeout=120)
            require(result.returncode == 0, f"Reference {args[0]} failed: {result.stderr[:1500]}")
            return result.stdout

        oracle("init", "-backend=false", "-input=false", "-no-color")
        for phase, mode in [("create", "normal"), ("no-op", "normal"), ("replace", "normal"), ("destroy", "destroy")]:
            if phase == "replace":
                for config in [native_config, reference_config]:
                    (config / "main.tf").write_text(configuration("v2"))
            native = self.plan(home, native_config, mode)
            args = ["plan", "-input=false", "-lock=false", "-no-color", "-out=reference.plan"]
            if mode == "destroy":
                args.append("-destroy")
            oracle(*args)
            reference = json.loads(oracle("show", "-json", "reference.plan"))
            expected = {item["address"]: item["change"]["actions"] for item in reference.get("resource_changes", []) if item["change"]["actions"] != ["no-op"]}
            require(actions(native) == expected, f"Native/reference mismatch during {phase}")
            if phase != "no-op":
                self.apply(home, native)
                oracle("apply", "-input=false", "-auto-approve", "-no-color", "reference.plan")

    def run(self):
        self.case("native-resource-lifecycle", self.lifecycle)
        self.case("clearance-required-before-mutation", self.clearance_required)
        self.case("stale-plan-rejected-after-state-advance", self.stale_plan)
        self.case("authenticated-plan-tampering-rejected", self.altered_artifact)
        self.case("clearance-bound-to-exact-plan", self.clearance_subject)
        self.case("sensitive-values-encrypted-and-absent-from-events", self.sensitive_storage)
        refusals = {
            "external-provider-refused": '''terraform {
  required_providers {
    random = {
      source = "hashicorp/random"
      version = "3.7.2"
    }
  }
}
resource "random_pet" "denied" {}
''',
            "provisioner-refused": '''resource "terraform_data" "denied" {
  provisioner "local-exec" {
    command = "touch must-never-exist"
  }
}
''',
            "backend-refused": '''terraform {
  backend "local" {
    path = "must-never-exist.tfstate"
  }
}
resource "terraform_data" "denied" {}
''',
            "remote-state-data-source-refused": '''data "terraform_remote_state" "denied" {
  backend = "local"
  config = { path = "must-never-read.tfstate" }
}
''',
        }
        for name, text in refusals.items():
            self.case(name, lambda root, text=text: self.unsupported(root, text))
        self.case("qualified-filesystem-function-refused", lambda root: self.forbidden_function(root, '''output "denied" {
  value = core::file("PRIVATE_PATH")
}
'''))
        self.case("dynamic-template-filesystem-function-refused", lambda root: self.forbidden_function(root, r'''variable "payload" {
  default = "$${file(\"PRIVATE_PATH\")}"
}
output "denied" {
  value = templatestring(var.payload, {})
}
'''))
        if self.reference:
            self.case("isolated-unmodified-upstream-action-equivalence", self.reference_lifecycle)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--engine", type=Path, default=ENGINE_ROOT / ".build/bin/flightdeck-engine")
    parser.add_argument("--reference-dir", type=Path)
    parser.add_argument("--report", type=Path, default=ENGINE_ROOT / ".build/conformance-report.json")
    args = parser.parse_args()
    binary = args.engine.resolve(strict=True)
    reference = reference_report = None
    if args.reference_dir:
        directory = args.reference_dir.resolve(strict=True)
        reference = directory / "bin/tofu-reference"
        reference_report = json.loads((directory / "reference-report.json").read_text())
        pin = json.loads((ENGINE_ROOT / "UPSTREAM.json").read_text())
        require(reference_report["upstreamCommit"] == pin["commit"], "Reference commit differs")
        require(reference_report["upstreamTree"] == pin["tree"], "Reference tree differs")
        require(reference_report["overlayApplied"] is False, "Reference has overlay")
        require(reference_report["binarySHA256"] == hashlib.sha256(reference.read_bytes()).hexdigest(), "Reference binary digest mismatch")
    harness = Harness(binary, reference)
    harness.run()
    report = {"schemaVersion": 1, "engineSHA256": hashlib.sha256(binary.read_bytes()).hexdigest(), "reference": reference_report, "cases": harness.results, "passed": all(r["status"] == "passed" for r in harness.results), "productionQualified": False, "qualificationScope": "isolated-local-built-in-provider-contracts-only"}
    args.report.parent.mkdir(parents=True, exist_ok=True)
    args.report.write_text(json.dumps(report, indent=2) + "\n")
    print(f"{sum(r['status'] == 'passed' for r in harness.results)}/{len(harness.results)} cases passed; report: {args.report}")
    return 0 if report["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
