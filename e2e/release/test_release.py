# Licensed to the Apache Software Foundation (ASF) under one
# or more contributor license agreements.  See the NOTICE file
# distributed with this work for additional information
# regarding copyright ownership.  The ASF licenses this file
# to you under the Apache License, Version 2.0 (the
# "License"); you may not use this file except in compliance
# with the License.  You may obtain a copy of the License at
#
#   http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing,
# software distributed under the License is distributed on an
# "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
# KIND, either express or implied.  See the License for the
# specific language governing permissions and limitations
# under the License.

"""Exercise gate behavior with bad evidence. Never use these fixtures to claim runtime coverage."""

import hashlib
import json
import tempfile
import unittest
from copy import deepcopy
from pathlib import Path
from unittest.mock import patch

import assets
import guidance
import managed
import operations
import plan
import proof
import sdk
import services
import versions
import workload
from versions import DEPS, GO, elf, modules, policy, save


class ClusterEnvironmentTest(unittest.TestCase):
    def test_cluster_keys_are_private_to_one_packaged_manager_and_its_collectors(self):
        with tempfile.TemporaryDirectory() as first, tempfile.TemporaryDirectory() as second:
            root = Path(first)
            manager = services.initialize(root, "operator")
            collector = managed.cluster_environment(root)
            other = services.initialize(Path(second), "operator")
            client = services.test_env(root, "arm64", "test", "operator", "test-password")
            self.assertEqual(set(collector), {"COMMON_SECRET", "CLUSTER_AUTH_ACTIVE_SECRET"})
            for key, value in collector.items():
                self.assertTrue(value and manager[key] == value and other[key] != value)
                self.assertTrue(key not in client and value not in str(client))
            self.assertEqual(len(collector["COMMON_SECRET"].encode()), 32)
            self.assertGreaterEqual(len(collector["CLUSTER_AUTH_ACTIVE_SECRET"].encode()), 32)
            self.assertTrue(collector["COMMON_SECRET"] != collector["CLUSTER_AUTH_ACTIVE_SECRET"])
            self.assertEqual((root / "cluster.json").stat().st_mode & 0o777, 0o600)
            with self.assertRaises(AssertionError):
                managed.cluster_environment(root / "other")
            (root / "cluster.json").chmod(0o644)
            with self.assertRaises(AssertionError):
                managed.cluster_environment(root)


class OrderReadbackTest(unittest.TestCase):
    def test_trace_has_to_be_the_successful_order_of_the_selected_program(self):
        tag = "hb-deadbeef-123"
        path = "/orders/" + tag
        sample = {"signal": "traces", "traceId": "a" * 32, "spanId": "b" * 16, "marker": path, "detail": True}
        attrs = {"url.full": "http://127.0.0.1:19520" + path, "http.response.status_code": 200}
        row = {"trace_id": sample["traceId"], "span_id": sample["spanId"], "span_attributes": attrs}
        proof.check_http_order(tag, sample, [row], business=False)
        warehouse = "/warehouse" + path
        direct = {**sample, "marker": warehouse}
        order = {**row, "span_attributes": {**attrs, "url.full": "http://127.0.0.1" + warehouse}}
        proof.check_http_order(tag, direct, [order], business=True)
        for marker, rows, business in ((sample, [order], False), (direct, [row], True), (direct, [order, order], True)):
            with self.assertRaisesRegex(ValueError, "Wrong HTTP order"):
                proof.check_http_order(tag, marker, rows, business=business)
        for change in (
            {"trace_id": "c" * 32},
            {"span_id": "d" * 16},
            {"span_attributes": {**attrs, "http.response.status_code": 404}},
            {"span_attributes": {**attrs, "url.full": "http://127.0.0.1/health", "code.file.path": path}},
        ):
            with self.assertRaisesRegex(ValueError, "Wrong HTTP order"):
                proof.check_http_order(tag, sample, [{**row, **change}], business=False)
        for change in ({"marker": tag}, {"spanId": ""}, {"detail": False}):
            with self.assertRaisesRegex(ValueError, "Wrong HTTP order"):
                proof.check_http_order(tag, {**sample, **change}, [row], business=False)


class LaunchGuideTest(unittest.TestCase):
    def test_each_launch_branch_has_one_owner_and_a_full_release_job(self):
        recipes = [r for plans in plan.LAUNCHES.values() for r in plans]
        excluded = {"opentelemetry_telemetrygen", "go_ebpf_preview"}
        self.assertCountEqual(recipes, [r.recipe for r in plan.ROUTES if r.recipe not in excluded])
        for arch in plan.RUNNERS:
            self.assertCountEqual(plan.groups(arch)["ui-guides"], plan.LAUNCHES.keys())
        for plans in plan.LAUNCHES.values():
            for modes in plans.values():
                self.assertTrue(modes)
                self.assertEqual(len(modes), len(set(modes)))
        self.assertEqual(95, sum(len(m) for plans in plan.LAUNCHES.values() for m in plans.values()))

    def test_php_image_evidence_checks_the_archive_and_the_image(self):
        for mode in ("docker", "compose"):
            build = "docker compose config --quiet && docker compose build orders" if mode == "compose" else "docker build -t orders ."
            hashes = {
                "install_install_and_verify_command": "18be2bc94472a9f6a2b9f5015f9cebc0c37b5d8b35d210e4fa341a8bd9c5e448",
                "configure_image": "28ecb20dca4046502afa44ba37caa0c996415e043d91bf31836aa27c337ea4b2",
                "install_install_command": "7cc7a5a3f8184c45e483dc6f5c8bc857db8090e54d70463f7a4660fe3544bbd6",
                "configure_build": hashlib.sha256(build.encode()).hexdigest(),
                "configure_exporter": "a" * 64, "configure_private_file": "b" * 64, "send_" + mode: "c" * 64,
            }
            if mode == "compose":
                hashes["configure_compose"] = "d" * 64
                send = b"docker compose up -d --no-build --pull never --no-deps --force-recreate orders"
                hashes["send_compose"] = hashlib.sha256(send).hexdigest()
            row = dict(mode=mode, recipe="php_php_generic_zero_code", hashes=hashes, downloads={}, launch={"target": "orders"},
                       phases={k: "send" if k.startswith("send_") else "prepare" for k in hashes})
            guidance.launch_steps(row)
            with self.assertRaisesRegex(ValueError, "Missing image preparation"):
                guidance.launch_steps(dict(row, hashes={**hashes, "configure_build": "f" * 64}))
            if mode == "compose":
                old = hashlib.sha256(b"docker compose up -d --build --no-deps --force-recreate orders").hexdigest()
                with self.assertRaisesRegex(ValueError, "Wrong Compose launch"):
                    guidance.launch_steps(dict(row, hashes={**hashes, "send_compose": old}))
            for changed in ("install_install_and_verify_command", "configure_image", "install_install_command", "install_pecl"):
                with self.assertRaisesRegex(ValueError, "Unverified PHP"):
                    guidance.launch_steps(dict(row, hashes={**hashes, changed: "e" * 64}))

    def test_existing_image_requires_a_preflight_check_and_skips_build(self):
        for mode, command in (
            ("docker", b"docker image inspect orders >/dev/null 2>&1 || docker pull orders"),
            ("compose", b"docker compose config --quiet && docker compose pull --policy missing orders"),
        ):
            hashes = {"configure_pull": hashlib.sha256(command).hexdigest()}
            if mode == "compose":
                launch = b"docker compose up -d --no-build --pull missing --no-deps --force-recreate orders"
                hashes["send_compose"] = hashlib.sha256(launch).hexdigest()
            row = dict(mode=mode, recipe="generic_generic_sdk_preview", launch={"target": "orders"}, hashes=hashes)
            guidance.container_launch(row)
            with self.assertRaisesRegex(ValueError, "Missing image check"):
                guidance.container_launch(dict(row, hashes={}))
            with self.assertRaisesRegex(ValueError, "Rebuilding"):
                guidance.container_launch(dict(row, hashes={**hashes, "configure_build": "d" * 64}))

    def test_incomplete_or_unrelated_launcher_evidence_fails(self):
        recipe = "nodejs_express_zero_code"
        mode = "npm"
        tag = "hb-guide"
        name = tag + "-branch-0"
        hashes = dict.fromkeys(
            ["configure_private_file", "configure_exporter", "configure_wrapper", "send_launch"], "c" * 64
        )
        row = {
            "name": name, "environment": "vm", "recipe": recipe, "mode": mode, "launch": {"mode": mode},
            "signals": {"metrics": "supported", "traces": "supported", "logs": "unsupported"},
            "checks": ["form", "render", "clipboard", "diagnosis", "empty-window"],
            "platform": "linux_arm64", "hashes": hashes,
            "downloads": {"configure_wrapper": hashes["configure_wrapper"]},
            "phases": {key: "send" if key == "send_launch" else "prepare" for key in hashes},
        }
        plan_id = "launch-nodejs"
        with tempfile.TemporaryDirectory() as directory, patch.dict(proof.LAUNCHES, {plan_id: {recipe: [mode]}}):
            root = Path(directory)
            (root / "screens").mkdir()
            (root / "facts").mkdir()
            for suffix in ("parameters", "instructions"):
                (root / "screens" / f"{name}-{suffix}.png").write_bytes(b"test")

            def check(rows):
                save(root / "facts" / f"{tag}-branches.json", rows)
                proof.check_launches(root, plan_id, tag, "arm64")

            check([row])
            for invalid in (
                [], [row, row], [dict(row, platform="linux_amd64")], [dict(row, environment="docker")],
                [dict(row, checks=row["checks"][:-1])], [dict(row, launch={"mode": "script"})],
                [dict(row, signals=dict(row["signals"], logs="supported"))], [dict(row, downloads={})],
                [dict(row, downloads={"configure_wrapper": "1" * 64})],
                [dict(row, downloads=dict(row["downloads"], configure_exporter="c" * 64))],
                [dict(row, phases=dict(row["phases"], send_launch="prepare"))],
                [dict(row, hashes={"configure_exporter": "c" * 64})],
            ):
                with self.assertRaises(ValueError):
                    check(invalid)
            (root / "screens" / f"{name}-instructions.png").write_bytes(b"")
            with self.assertRaisesRegex(ValueError, "Missing launch view"):
                check([row])


class GuidedSenderTest(unittest.TestCase):
    def test_swift_reuses_only_the_resolved_dependencies_across_workspaces(self):
        with tempfile.TemporaryDirectory() as work:
            root = Path(work)
            prefetch = root / "swift/checkout/.build"
            prefetch.mkdir(parents=True)
            (prefetch / "workspace-state.json").write_text("resolved")
            for name in ("direct", "forwarded"):
                case = root / name
                case.mkdir()
                env = sdk.environment("swift", case, root, {})
                self.assertEqual(Path(env["HOME"]), case)
                self.assertEqual(Path(env["TMPDIR"]).parent, case)
                self.assertTrue(Path(env["TMPDIR"]).is_dir())
                self.assertEqual((case / ".build/workspace-state.json").read_text(), "resolved")

    def test_linux_routes_are_distinct_even_for_the_same_swift_sdk(self):
        selected = [route for route in plan.PATHS if route.guide_key]
        self.assertEqual(len(selected), 28)
        self.assertEqual(len({route.recipe for route in selected}), 27)
        self.assertNotIn("powershell", {route.source for route in plan.ROUTES})
        self.assertNotIn("pwsh", assets.LOCK)
        self.assertEqual(len({route.guide_key for route in selected}), 28)
        self.assertEqual(
            {route.guide_key for route in selected if route.source == "swift"}, {"swift", "swiftRelay"}
        )
        self.assertEqual({route.guide_key for route in selected if route.source == "python"}, {"django", "flask"})

    def test_python_proof_requires_the_selected_settings_and_real_default_entry(self):
        for framework in ("django", "flask"):
            route = next(r for r in plan.PATHS if r.recipe == f"python_{framework}_zero_code")
            for wire in ("grpc", "http"):
                setup = {"transport": "grpc" if wire == "grpc" else "http_protobuf", "entrypoint": "app.py"}
                if framework == "django":
                    setup.update(entrypoint="manage.py", djangoSettingsModule="checkout.settings")
                guide = {"service": {"name": "orders"}, "setup": setup, "intakeProfileId": "server-direct"}
                proof.guidance.inputs(route, guide, f"{framework}-{wire}")
                for bad in (dict(setup, entrypoint="hidden.py"), dict(setup, djangoSettingsModule="wrong.settings")):
                    with self.assertRaises(ValueError):
                        proof.guidance.inputs(route, dict(guide, setup=bad), f"{framework}-{wire}")

    def test_first_run_cannot_hide_a_missing_identity_variant_or_retry(self):
        names = ("Required service name only", "All service attributes")

        def passed(platform):
            return {
                "status": "passed",
                "retry": 0,
                "annotations": [{"type": "sender-platform", "description": platform}],
            }

        suites = [
            {"title": name, "specs": [{"tests": [{"results": [passed("linux_arm64")]}]}]} for name in names
        ]
        report = {"suites": [{"suites": suites}], "errors": []}
        self.assertEqual(
            services.first_run_results(report, "arm64"),
            {name: {"status": "passed", "platform": "linux_arm64"} for name in names},
        )
        result = suites[0]["specs"][0]["tests"][0]["results"][0]
        for annotations in (
            [],
            passed("linux_amd64")["annotations"],
            passed("linux_arm64")["annotations"] * 2,
        ):
            result["annotations"] = annotations
            with self.assertRaisesRegex(ValueError, "platform"):
                services.first_run_results(report, "arm64")
        result.update(passed("linux_arm64"))
        for invalid in (suites[:1], suites * 2, [suites[0], suites[0]]):
            with self.assertRaises(ValueError):
                services.first_run_results({"suites": [{"suites": invalid}], "errors": []}, "arm64")
        result = suites[1]["specs"][0]["tests"][0]["results"][0]
        for status, retry in (("skipped", 0), ("failed", 0), ("passed", 1)):
            result.update(status=status, retry=retry)
            with self.assertRaises(ValueError):
                services.first_run_results(report, "arm64")

        result.update(status="failed", error={"stack": "secret\nabc/telemetry-onboarding.live.ts:256:42"})
        with self.assertRaisesRegex(ValueError, "^First-run failed in All service attributes at line 256$"):
            services.first_run_results(report, "arm64")

    def test_first_run_proof_requires_native_platform_for_both_flows(self):
        for arch, other in (("amd64", "arm64"), ("arm64", "amd64")):
            records = {
                key: {"status": "passed", "platform": "linux_" + arch} for key in proof.FIRST_RUN_SCOPES
            }
            proof.check_first_run(records, arch)
            for bad in ("linux_" + other, "", None):
                records["All service attributes"]["platform"] = bad
                with self.assertRaisesRegex(ValueError, "first-run"):
                    proof.check_first_run(records, arch)
            with self.assertRaisesRegex(ValueError, "first-run"):
                proof.check_first_run({key: "passed" for key in proof.FIRST_RUN_SCOPES}, arch)

    def test_an_offline_retry_must_reuse_the_window_and_avoid_a_false_receipt(self):
        service = {"name": "checkout"}
        waiting = {"logs": {"status": "waiting"}}

        def clock(start, skew):
            return {
                "skewMs": skew,
                "pollSkewMs": skew,
                "sentStartedAt": False,
                "detectedAt": start,
                "deadlineAt": start + 120_000,
                "pollRequestStartedAt": start,
                "pollStartedAt": start,
                "pollDetectedAt": start + 3000,
                "pollDeadlineAt": start + 120_000,
            }

        facts = {
            "waiting": {
                "polls": 15,
                "startedAt": 10,
                "deadline": 120010,
                "decision": "manual_retry",
                "expiredAt": 120018,
                "restartedAt": 120030,
                "before": waiting,
                "after": waiting,
                "fast": clock(10, 300_000),
                "slow": clock(120030, -300_000),
            },
            "edit": {"service": service, "previous": 120030, "current": 120040},
            "offline": {"startedAt": 10, "retriedAt": 10, "links": 0, "service": service},
        }
        proof.check_negative("idle", service, facts.__getitem__)
        for direction in ("fast", "slow"):
            window = facts["waiting"][direction]
            start = window["detectedAt"]
            for field, value in (
                ("skewMs", -window["skewMs"]),
                ("pollSkewMs", 0),
                ("sentStartedAt", True),
                ("detectedAt", start + 1),
                ("deadlineAt", start + 120_001),
                ("pollRequestStartedAt", None),
                ("pollRequestStartedAt", start + 1),
                ("pollStartedAt", start + 1),
                ("pollDetectedAt", start),
                ("pollDetectedAt", start + 120_000),
                ("pollDeadlineAt", start + 120_001),
            ):
                with self.subTest(direction=direction, field=field, value=value):
                    changed = deepcopy(facts)
                    changed["waiting"][direction][field] = value
                    with self.assertRaises(ValueError):
                        proof.check_negative("idle", service, changed.__getitem__)
        for name, value in (
            ("decision", "continue_polling"),
            ("expiredAt", 120009),
            ("expiredAt", 120030),
            ("expiredAt", 120050),
        ):
            changed = deepcopy(facts)
            changed["waiting"][name] = value
            with self.assertRaises(ValueError):
                proof.check_negative("idle", service, changed.__getitem__)
        for name, value in (("links", 1), ("retriedAt", 20), ("startedAt", 20), ("service", {})):
            changed = deepcopy(facts)
            changed["offline"][name] = value
            with self.assertRaises(ValueError):
                proof.check_negative("idle", service, changed.__getitem__)

    def test_guides_require_every_browser_case_on_the_requested_cpu(self):
        statuses = {("arm64", case): "passed" for case in plan.browser_cases()}
        statuses[("arm64", "prometheus-sample")] = "failed"
        del statuses[("arm64", "permission")]
        rows = {(g["guide"], g["arch"]): g for g in plan.guide_results(statuses)}
        self.assertEqual(len(rows), 56)
        self.assertEqual(rows["django", "arm64"]["state"], "passed")
        self.assertEqual(rows["flask", "amd64"]["state"], "not-run")
        self.assertEqual(rows["scrape", "arm64"]["state"], "failed")
        self.assertEqual(rows["file", "arm64"]["state"], "not-run")
        self.assertEqual(rows["host", "arm64"]["state"], "passed")
        self.assertEqual(rows["host", "amd64"]["state"], "not-run")
        self.assertEqual(rows["swiftRelay", "amd64"]["state"], "preview-not-run")
        self.assertEqual(rows["swiftRelay", "arm64"]["cases"], {"swift-external": "passed"})
        self.assertEqual(rows["quick", "arm64"]["signals"], ["metrics", "logs", "traces"])
        self.assertEqual(rows["go", "amd64"]["signals"], ["metrics", "traces"])

    def test_incomplete_or_wrong_guidance_cannot_pass(self):
        tag = "hb-guide"
        route = proof.CASES["otlp"]
        guide = {
            "recipe": route.recipe,
            "service": {"name": tag},
            "intakeProfileId": "server-direct",
            "signals": route.statuses("arm64", "vm"),
            "setup": {
                "transport": "http_protobuf",
                "hybrid": {
                    "identity": "edge-" + tag,
                    "managerHost": "127.0.0.1",
                    "managerPort": 19481,
                    "collectorIp": "127.0.0.1",
                },
            },
            "steps": {
                "destination": {
                    "route": "HertzBeat Hybrid Collector → HertzBeat Server",
                    "endpoint": "http://127.0.0.1:19480/api/otlp",
                    "copied": "http://127.0.0.1:19480/api/otlp",
                    "transport": "http_protobuf",
                    "refreshed": True,
                },
                "startHint": "Install first, then start the check.",
                "key": "hybrid",
                "prepare": "Run the Collector on the same host.",
                "send": "Send a new request.",
                "optional": ["versions"],
                "files": {"configure_source": "wizard.yml"},
                "downloads": {"configure_source": "a" * 64},
                "credential": "confirmed",
                "protectedIds": ["configure_environment"],
                "phases": {
                    **dict.fromkeys(
                        (
                            "configure_environment",
                            "configure_source",
                            "start_collector",
                            "install_telemetrygen",
                        ),
                        "prepare",
                    ),
                    "probe_http": "send",
                    "probe_grpc": "send",
                },
                "help": {
                    "missing": ["metrics", "logs", "traces"],
                    "source": "Check the Go child process.",
                    "causes": ["producer", "network", "credentials", "scope", "storage"],
                },
            },
        }
        guide["hashes"] = dict.fromkeys(guide["steps"]["phases"], "a" * 64)
        proof.guidance.steps(route, guide, "otlp")
        anonymous = deepcopy(guide)
        anonymous["steps"]["credential"] = "anonymous"
        with self.assertRaises(ValueError):
            proof.guidance.steps(route, anonymous, "otlp")
        for saved in (
            {},
            {"configure_source": "c" * 64},
            {"configure_source": "a" * 64, "configure_environment": "a" * 64},
        ):
            broken = deepcopy(guide)
            broken["steps"]["downloads"] = saved
            with self.assertRaises(ValueError):
                proof.guidance.steps(route, broken, "otlp")
        for missing in (
            "key",
            "startHint",
            "prepare",
            "send",
            "phases",
            "files",
            "downloads",
            "help",
            "protectedIds",
            "destination",
        ):
            broken = deepcopy(guide)
            del broken["steps"][missing]
            with self.subTest(missing=missing), self.assertRaises((KeyError, ValueError)):
                proof.guidance.steps(route, broken, "otlp")
        for field, value in (
            ("endpoint", "http://127.0.0.1:4318"),
            ("copied", ""),
            ("transport", "grpc"),
            ("refreshed", False),
            ("route", "Application → HertzBeat Server"),
        ):
            changed = deepcopy(guide)
            changed["steps"]["destination"][field] = value
            with self.subTest(field=field), self.assertRaises(ValueError):
                proof.guidance.steps(route, changed, "otlp")
        for key, value in [("transport", "grpc"), ("hybrid", {}), ("entrypoint", "hidden.jar")]:
            broken = deepcopy(guide)
            broken["setup"][key] = value
            with self.subTest(key=key), self.assertRaises(ValueError):
                proof.guidance.steps(route, broken, "otlp")
        for field, wrong in (("missing", ["traces"]), ("causes", ["producer"]), ("source", "")):
            broken = deepcopy(guide)
            broken["steps"]["help"][field] = wrong
            with self.assertRaises(ValueError):
                proof.guidance.steps(route, broken, "otlp")
        for missing in ("probe_http", "probe_grpc", "start_collector"):
            broken = deepcopy(guide)
            del broken["hashes"][missing]
            del broken["steps"]["phases"][missing]
            with self.assertRaises(ValueError):
                proof.guidance.steps(route, broken, "otlp")

    def test_generator_installation_must_match_the_browser_and_pinned_go_module(self):
        guide = {"hashes": {"install_telemetrygen": "d" * 64}}
        expected = {
            "go": "go1.27.5",
            "module": "mod\tgithub.com/open-telemetry/opentelemetry-collector-contrib/cmd/telemetrygen"
            "\tv0.167.0\th1:T31eoqKETrEvVDfNBz3G8oOxUwRJk5Jb7UoVM5YnZQY=",
            "sha256": "e" * 64,
            "command": "d" * 64,
        }
        proof.guidance.generator(guide, expected)
        for key in expected:
            with self.subTest(key=key), self.assertRaises(ValueError):
                proof.guidance.generator(guide, {**expected, key: "different"})

    def test_managed_export_is_a_literal_shell_assignment(self):
        spec = "export HERTZBEAT_OTLP_HTTP_ENDPOINT='http://127.0.0.1:19480/api/otlp'"
        self.assertEqual(
            managed.assignment(spec), ("HERTZBEAT_OTLP_HTTP_ENDPOINT", "http://127.0.0.1:19480/api/otlp")
        )
        for line in (
            "export IDENTITY=$(hostname)",
            "IDENTITY=demo",
            "export IDENTITY=only; echo more",
            "export IDENTITY=demo # extra",
            "export COLLECTOR_IP=127.0.0.1 --extra",
        ):
            with self.assertRaises(ValueError):
                managed.assignment(line)

    def test_runtime_rejects_php_packages_without_the_composer_project(self):
        packages = {
            "open-telemetry/sdk": "1.19.0",
            "open-telemetry/opentelemetry-auto-psr18": "1.5.0",
            "guzzlehttp/guzzle": "8.8.1",
        }
        deps = {"runtime": "8.3 1.5.0", "packages": packages}
        with self.assertRaises(ValueError):
            proof.check_versions("php", "arm64", "http", deps)
        proof.check_versions("php", "arm64", "http", {**deps, "composerLock": "a" * 64})
        with self.assertRaises(ValueError):
            proof.check_versions("php", "arm64", "http", {
                **deps, "composerLock": "a" * 64, "packages": {**packages, "guzzlehttp/guzzle": "8.7.0"}
            })

    def test_node_packages_require_clean_project_install_evidence(self):
        deps = {
            "runtime": "v22.24.0",
            "@opentelemetry/api": "1.10.0",
            "@opentelemetry/auto-instrumentations-node": "0.84.1",
        }
        proof.check_versions("node", "arm64", "http", {**deps, "packageLock": "a" * 64})
        for invalid in (deps, {**deps, "express": "5.3.0"}, {**deps, "packageLock": "a" * 64}):
            with self.assertRaises(ValueError):
                proof.check_versions("express", "arm64", "http", invalid)

    def test_changed_or_renamed_configuration_is_rejected(self):
        guide = {
            "hashes": {"configure_source": "abc"},
            "steps": {"files": {"configure_source": "vector.yaml"}},
        }
        guidance = proof.guidance
        process = {"config": "abc", "file": "vector.yaml"}
        guidance.configuration(guide, process)
        for diff in ({"config": "different"}, {"file": "outside.yaml"}):
            with self.assertRaises(ValueError):
                guidance.configuration(guide, {**process, **diff})

    def test_copied_program_is_executed_as_written_without_exporter_overrides(self):
        service = {
            "name": "checkout",
            "namespace": "orders",
            "environment": "lab",
            "serviceInstanceId": "one",
        }
        block = workload.CLEAR_OVERRIDES + """export OTEL_EXPORTER_OTLP_ENDPOINT='http://127.0.0.1:19480/api/otlp'
export OTEL_EXPORTER_OTLP_PROTOCOL='http/protobuf'
export OTEL_EXPORTER_OTLP_HEADERS='Authorization=Bearer%20private-test'
export OTEL_SERVICE_NAME=checkout
export OTEL_RESOURCE_ATTRIBUTES='service.namespace=orders,deployment.environment.name=lab,service.instance.id=one'"""
        launch = "MODE='inline' /bin/bash -c 'echo $OTEL_SERVICE_NAME $MODE'"
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            data = {"configure_exporter": block, "start_start_command": launch}
            workload.exported(block, service, "private-test", False)
            for invalid in (
                block.removeprefix(workload.CLEAR_OVERRIDES),
                block.replace(" OTEL_EXPORTER_OTLP_LOGS_HEADERS", ""),
                block.replace("OTEL_EXPORTER_OTLP_TRACES_ENDPOINT", "OTEL_PROPAGATORS"),
                block.replace("export ", "unset OTEL_PROPAGATORS\nexport ", 1),
            ):
                with self.assertRaises(ValueError):
                    workload.exported(invalid, service, "private-test", False)
            django = block + "\nexport DJANGO_SETTINGS_MODULE='checkout.settings'"
            workload.exported(django, service, "private-test", False, "django")
            for altered in (block, django.replace("checkout.settings", "wrong.settings")):
                with self.assertRaises(ValueError):
                    workload.exported(altered, service, "private-test", False, "django")
            with self.assertRaises(ValueError):
                workload.exported(django, service, "private-test", False, "flask")
            with patch("workload.wait_for_check", return_value={}):
                result, timing = workload.launch(data, "start_start_command", root, {}, "private-test")
                self.assertEqual(result.strip(), "checkout inline")
                self.assertEqual(
                    timing["commands"],
                    {
                        "configure_exporter": workload.digest(
                            block.replace("private-test", "${HERTZBEAT_TOKEN}")
                        ),
                        "start_start_command": workload.digest(launch),
                    },
                )
                with self.assertRaises(ValueError):
                    workload.launch(
                        data, "start_start_command", root, {"OTEL_TRACES_EXPORTER": "otlp"}, "private-test"
                    )
            self.assertNotIn("private-test", (root / "client.log").read_text())
        with self.assertRaises(ValueError):
            workload.exported(
                block.replace("NAME=checkout", "NAME=check\\out"), service, "private-test", False
            )

    def test_script_receipt_rejects_direct_jar_launch_and_missing_wrapper(self):
        self.assertIn("spring-script-http", plan.groups("arm64")["web"])
        self.assertIn("spring-script-http", plan.groups("amd64")["web"])
        hashes = {"start_script_command": "b" * 64, "start_start_command": "a" * 64, "configure_exporter": "c" * 64}
        guide = {"hashes": hashes}
        commands = {key: hashes[key] for key in ("configure_exporter", "start_script_command")}
        runtime = {
            "preparedAt": 8, "launchedAt": 12, "commands": commands, "script": True, "framework": "spring",
            "orderMarker": "warehouse order", "applicationOrigin": "release-business-fixture", "examples": {},
            "versions": {"applicationSHA256": "f" * 64},
            "existingApplication": workload.business_identity("spring", "checkout.jar", "f" * 64),
        }
        window = {"startedAt": 10, "windowEndAt": 120010}
        proof.guidance.application(guide, runtime, window, "spring-script-http")
        direct = {key: hashes[key] for key in ("configure_exporter", "start_start_command")}
        for change in ({"commands": direct}, {"script": False}, {"commands": {}}):
            with self.assertRaises(ValueError):
                proof.guidance.application(guide, {**runtime, **change}, window, "spring-script-http")

    def test_existing_program_requires_the_selected_entry_and_original_instrumentation(self):
        for case, entry in guidance.EXISTING_APPS.items():
            app = case.removesuffix("-http")
            family = workload.FAMILY.get(app, app)
            expected = workload.EXISTING_ENTRY[family]
            with self.subTest(case=case), tempfile.TemporaryDirectory() as directory:
                self.assertEqual(entry, expected)
                folder = Path(directory)
                program = folder / entry
                program.parent.mkdir(exist_ok=True)
                files, _ = workload.business_sources(app, entry)
                for name, text in files.items():
                    (folder / name).write_text(text)
                if entry not in files:
                    program.write_text("compiled warehouse")
                identity = workload.business_identity(app, entry, versions.sha(program))
                (folder / "business.json").write_text(json.dumps(identity))
                command = workload.START[family].rsplit(" ", 1)[0] + " " + entry
                blocks = {"start_start_command": command}
                self.assertEqual(workload.check_existing(folder, app, entry, blocks), identity)
                for wrong in (workload.START[family], entry, "OTEL_SERVICE_NAME=extra " + command):
                    with self.assertRaisesRegex(ValueError, "Unexpected application entry"):
                        workload.check_existing(folder, app, entry, {"start_start_command": wrong})
                with self.assertRaisesRegex(ValueError, "Unexpected example"):
                    workload.check_existing(folder, app, entry, dict(blocks, example_setup="demo"))
                alias = folder / "alias"
                alias.hardlink_to(program)
                with self.assertRaisesRegex(ValueError, "Unexpected installed application"):
                    workload.check_existing(folder, app, entry, blocks)
                alias.unlink()
                program.write_text("different")
                with self.assertRaisesRegex(ValueError, "Unexpected installed application"):
                    workload.check_existing(folder, app, entry, blocks)

    def test_existing_entry_needs_a_distinct_request_and_unchanged_installation(self):
        service = {"name": "inventory"}
        version = {"applicationSHA256": "d" * 64, "agentSHA256": "e" * 64}
        identity = workload.business_identity("java", "warehouse.jar", "d" * 64)
        first = {
            "versions": {**version, "applicationSHA256": "a" * 64}, "traceId": "1" * 32, "framework": "java",
            "applicationOrigin": "wizard-example", "orderMarker": "order", "existingApplication": identity,
        }
        guide = {"service": service, "hashes": {"configure_exporter": "a" * 64, "start_start_command": "b" * 64}}
        hashes = {"configure_exporter": "a" * 64, "start_start_command": "c" * 64}
        direct = {
            "service": service, "setup": {"transport": "http_protobuf", "entrypoint": "warehouse.jar"},
            "phases": {"configure_exporter": "prepare", "start_start_command": "send"}, "hashes": hashes,
        }
        client = {
            "versions": version, "entrypoint": "warehouse.jar", "examples": {}, "traceId": "2" * 32,
            "framework": "java", "existingApplication": identity, "orderMarker": "warehouse order",
            "applicationOrigin": "release-business-fixture",
            "preparedAt": 9, "launchedAt": 12, "commands": hashes,
        }

        def check(run=client, screen=direct, start=10):
            guidance.existing_app("java-http", guide, first, run, {"detectedAt": 9},
                                  {"startedAt": start, "windowEndAt": start + 120000}, screen)

        check()
        for change in ({"traceId": first["traceId"]}, {"entrypoint": "checkout.jar"}, {"examples": {"example_setup": "e"}},
                       {"versions": {"applicationSHA256": "f" * 64}}, {"script": True}, {"commands": guide["hashes"]},
                       {"existingApplication": {}}, {"orderMarker": "order"}, {"versions": first["versions"]},
                       {"versions": {**version, "agentSHA256": "f" * 64}}, {"applicationOrigin": "wizard-example"}):
            with self.assertRaises(ValueError):
                check(dict(client, **change))
        for change in ({"hashes": guide["hashes"]}, {"hashes": {**hashes, "example_source": "a" * 64}},
                       {"service": {"name": "other"}}, {"phases": {}}):
            with self.assertRaises(ValueError):
                check(screen=dict(direct, **change))
        with self.assertRaisesRegex(ValueError, "fresh order"):
            check(start=9)

    def test_existing_application_restarts_require_the_scoped_script_and_unchanged_program(self):
        self.assertEqual(
            proof.guidance.RESTART_CASES,
            {
                "java-http", "spring-script-http", "node-http", "express-http", "dotnet-http",
                "django-http", "flask-http", "php-http", "laravel-http",
            },
        )
        hashes = {"configure_exporter": "exporter", "install_install_command": "setup"}
        guide = {"hashes": hashes, "service": {"name": "app"}}
        setup = {
            "transport": "http_protobuf",
            "launch": {"mode": "script", "target": "bin/run-orders.sh"},
            "djangoSettingsModule": "checkout.settings",
        }
        launcher = {
            "service": guide["service"],
            "setup": setup,
            "pythonPrefix": "opentelemetry-instrument --logs_exporter otlp",
            "hashes": {
                **hashes, "configure_private_file": "file", "send_launch": "script", "configure_launcher": "source",
            },
        }
        versions = {"applicationSHA256": "a" * 64}
        first = {"versions": versions, "framework": "django", "traceId": None}
        second = {
            **first, "script": True, "preparedAt": 15, "launchedAt": 19, "cleanRestart": True,
            "pythonPrefix": launcher["pythonPrefix"],
            "commands": {k: v for k, v in launcher["hashes"].items() if not k.startswith("install_")},
        }
        args = (guide, first, second, {"detectedAt": 12}, {"startedAt": 16, "windowEndAt": 120016})
        proof.guidance.restart(*args, launcher)
        for bad in (
            {"pythonPrefix": ""},
            {"setup": {**setup, "djangoSettingsModule": "other.settings"}},
            {"hashes": {**launcher["hashes"], "install_install_command": "other"}},
        ):
            with self.assertRaises(ValueError):
                proof.guidance.restart(*args, {**launcher, **bad})
        for bad in ({"script": False}, {"versions": {"applicationSHA256": "b" * 64}}):
            with self.assertRaises(ValueError):
                proof.guidance.restart(guide, first, {**second, **bad}, *args[3:], launcher)

    def test_restart_needs_a_fresh_request_and_the_same_jars_and_saved_configuration(self):
        hashes = {key: key * 2 for key in ("start_script_command", "start_script_persistent", "configure_exporter")}
        launcher = {
            "service": {"name": "app"},
            "setup": {"transport": "http_protobuf", "launch": {"mode": "script", "target": "bin/run-orders.sh"}},
            "hashes": {
                "configure_private_file": "file", "send_launch": "script",
                "configure_launcher": hashes["start_script_persistent"],
                "configure_exporter": hashes["configure_exporter"],
            },
        }
        guide = {"hashes": hashes, "service": launcher["service"]}
        versions = {"agentSHA256": "a" * 64, "applicationSHA256": "b" * 64}
        first = {
            "versions": versions, "framework": "spring", "script": True, "traceId": "a" * 32,
            "orderMarker": "warehouse order", "applicationOrigin": "release-business-fixture", "examples": {},
            "existingApplication": workload.business_identity("spring", "checkout.jar", versions["applicationSHA256"]),
        }
        last = {
            **first, "traceId": "c" * 32, "preparedAt": 15, "launchedAt": 19, "cleanRestart": True,
            "commands": dict(launcher["hashes"]),
        }
        receipt = {"detectedAt": 12}
        window = {"startedAt": 16, "windowEndAt": 120016}
        proof.guidance.restart(guide, first, last, receipt, window, launcher)
        for change in (
            {"traceId": first["traceId"]}, {"cleanRestart": False},
            {"versions": {**versions, "applicationSHA256": "c" * 64}},
            {"versions": {**versions, "agentSHA256": "c" * 64}},
            {"commands": {key: hashes[key] for key in ("configure_exporter", "start_script_command")}},
        ):
            with self.assertRaises(ValueError):
                proof.guidance.restart(guide, first, {**last, **change}, receipt, window, launcher)
        with self.assertRaises(ValueError):
            proof.guidance.restart(guide, first, last, {"detectedAt": 17}, window, launcher)
        for change in ({"service": {}}, {"setup": {}}, {"hashes": {**launcher["hashes"], "configure_exporter": "other"}}):
            with self.assertRaises(ValueError):
                proof.guidance.restart(guide, first, last, receipt, window, {**launcher, **change})

    def test_runtime_needs_the_same_source_and_a_check_after_compilation(self):
        examples = {"example_source": "a" * 64, "example_setup": "b" * 64}
        launch = {"configure_exporter": "d" * 64, "start_start_command": "e" * 64}
        guide = {"hashes": {**examples, **launch}}
        timing = {"preparedAt": 19, "launchedAt": 22, "examples": examples, "commands": launch}
        window = {"startedAt": 20, "windowEndAt": 120020}
        proof.guidance.application(guide, timing, window)
        for changes in (
            {"preparedAt": 21},
            {"launchedAt": 19},
            {"launchedAt": 120021},
            {"examples": {}},
            {"examples": {"example_source": "c" * 64}},
            {"commands": {}},
        ):
            with self.assertRaises(ValueError):
                proof.guidance.application(guide, {**timing, **changes}, window)


class SupervisorTest(unittest.TestCase):
    @patch("managed.time.sleep")
    def test_register_only_after_one_live_packaged_jvm_is_visible(self, pause):
        with (
            patch.object(managed, "supervisors", side_effect=[[], [7, 8], [7], [8]]),
            patch.object(managed, "started", side_effect=[None, "135"]),
        ):
            record = managed.wait_for(managed.supervisor_record, 2)
        self.assertEqual(record, {"java": 8, "javaStart": "135"})
        self.assertEqual(pause.call_count, 3)

    def test_absent_or_ambiguous_jvms_never_qualify(self):
        for pids in ([], [7, 8]):
            with (
                self.subTest(pids=pids),
                patch.object(managed, "supervisors", return_value=pids),
                patch.object(managed.time, "monotonic", side_effect=[0, 1, 3]),
                patch.object(managed.time, "sleep"),
                self.assertRaises(TimeoutError),
            ):
                managed.wait_for(managed.supervisor_record, 2)

    def test_cleanup_unrecorded_start_requires_own_live_jvm(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "startup.log").touch()
            with (
                patch.multiple(
                    managed, case=root, home=root / "edge", pid_record=root / "children.json", create=True
                ),
                patch.object(managed, "supervisors", side_effect=[[7], [7], []]),
                patch.object(managed, "started", side_effect=["135", "135", None]),
                patch.object(managed, "opened", return_value=False),
                patch.object(managed, "emit"),
                patch.object(managed.os, "kill") as kill,
            ):
                managed.stop()
                kill.assert_called_once_with(7, managed.signal.SIGTERM)

    def test_cleanup_never_signals_a_reused_or_ambiguous_pid(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "startup.log").touch()
            for pids in ([7, 8], [7]):
                with (
                    self.subTest(pids=pids),
                    patch.multiple(
                        managed, case=root, home=root / "edge", pid_record=root / "children.json", create=True
                    ),
                    patch.object(managed, "supervisors", return_value=pids),
                    patch.object(managed, "started", side_effect=["135", "136"]),
                    patch.object(managed.os, "kill") as kill,
                    self.assertRaises(AssertionError),
                ):
                    managed.stop()
                kill.assert_not_called()


class SelectionTest(unittest.TestCase):
    def test_matrix_only_selects_native_linux(self):
        self.assertEqual({"amd64": "ubuntu-24.04", "arm64": "ubuntu-24.04-arm"}, plan.RUNNERS)
        self.assertEqual(["critical", "critical"], [x["group"] for x in plan.jobs("critical")])
        jobs = plan.jobs("full")
        for arch, runner in plan.RUNNERS.items():
            groups = plan.groups(arch)
            self.assertEqual(set(groups), {j["group"] for j in jobs if j["runner"] == runner})
            cases = [name for names in groups.values() for name in names]
            self.assertEqual(len(set(cases)), len(cases))
            for key in (
                "otlp",
                "prometheus",
                "prometheus-sample",
                "host",
                "file",
                "permission",
                "unsupported",
            ):
                self.assertIn(key, groups["critical"])
            self.assertNotIn("go_ebpf_preview", cases)
            self.assertEqual("vector" in cases, arch == "arm64")

    def test_receipt_keeps_platform_qualifications_and_omits_extra_catalog_fields(self):
        recipe = {
            "id": "vector", "environments": ["vm"], "platforms": ["linux_amd64", "linux_arm64"],
            "signals": {"logs": "supported"},
        }
        for extra in ({}, {"previewPlatforms": ["linux_amd64"]}):
            expected = {**recipe, **extra}
            self.assertEqual(services.recipe_evidence({**expected, "inputs": ["ignore"]}), expected)

    def test_configuration_and_native_execution_are_separate_for_host_guides(self):
        host = [r for r in plan.ROUTES if r.amd64_preview]
        self.assertEqual(len(host), 11)
        for route in host:
            self.assertNotIn("supported", route.statuses("amd64", "vm").values())
            self.assertEqual(route.rendered("amd64", "vm"), route.signals.lower())
            recipe = {
                "id": route.recipe,
                "environments": ["vm"],
                "platforms": ["linux_amd64", "linux_arm64"],
                "previewPlatforms": ["linux_amd64"],
                "signals": route.statuses("arm64", "vm"),
            }
            data = {"recipes": [recipe], "sources": []}
            self.assertNotIn(route.recipe + " deployment", plan.catalog_gaps(data))
            del recipe["previewPlatforms"]
            self.assertIn(route.recipe + " deployment", plan.catalog_gaps(data))
            wrong = {("amd64", case): "passed" for case in route.cases}
            self.assertNotIn("passed", [row["state"] for row in plan.coverage(wrong)
                             if row["recipe"] == route.recipe and row["arch"] == "amd64"])

    def test_python_compatibility_never_upgrades_the_logging_preview(self):
        for route in (r for r in plan.ROUTES if r.source == "python"):
            recipe = {
                "id": route.recipe,
                "platforms": ["linux_amd64", "linux_arm64"],
                "environments": ["vm", "docker", "kubernetes"],
                "signals": {"metrics": "supported", "logs": "preview", "traces": "supported"},
            }
            data = {"recipes": [recipe], "sources": []}
            self.assertNotIn(route.recipe + " signals", plan.catalog_gaps(data))
            recipe["signals"]["logs"] = "supported"
            self.assertIn(route.recipe + " signals", plan.catalog_gaps(data))
            for arch in plan.RUNNERS:
                for env in ("vm", "docker", "kubernetes"):
                    self.assertEqual("preview", route.statuses(arch, env)["logs"])
            rows = [
                r
                for r in plan.coverage({("arm64", c): "passed" for c in route.cases})
                if r["recipe"] == route.recipe and r["deployment"] == "vm" and r["arch"] == "arm64"
            ]
            self.assertEqual(3, len(rows))
            self.assertEqual({"preview-only"}, {row["state"] for row in rows})

    def test_go_logs_are_scoped_to_the_only_proven_host_variant(self):
        go = next(r for r in plan.ROUTES if r.recipe == "go_go_generic_sdk")
        self.assertEqual("supported", go.statuses("arm64", "vm")["logs"])
        self.assertEqual("preview", go.statuses("arm64", "docker")["logs"])
        self.assertEqual("preview", go.statuses("amd64", "vm")["logs"])


    def test_manual_groups_cover_every_browser_operation_on_both_architectures(self):
        cases = {case for group in plan.UI_SCENARIOS.values() for case in group}
        self.assertEqual(cases, set(operations.SCREENS))
        for cpu in plan.RUNNERS:
            shards = plan.groups(cpu)
            for group in plan.UI_SCENARIOS:
                self.assertEqual(set(shards[group]), set(plan.UI_SCENARIOS[group]))
            self.assertTrue(cases.isdisjoint(shards["critical"]))
            self.assertEqual(cpu == "arm64", "swift-external" in shards.get("swift", []))

    def test_non_sender_cases_are_only_in_the_full_package_plan(self):
        expected = {
            "ui-signals": {"signal-route", "monitor-dashboard", "time-window", "service-map", "resource-scope"},
            "ui-alerts": {"alert-scope", "policy-group", "policy-inhibit", "policy-silence", "notice-flow"},
            "ui-settings": {"session-roundtrip", "system-locale", "route-ownership"},
            "ui-collector": {"collector-state", "managed-config"},
        }
        self.assertEqual({k: set(v) for k, v in plan.UI_SCENARIOS.items()}, expected)
        for cpu in plan.RUNNERS:
            for mode in ("critical", "full"):
                grouped = [job["group"] for job in plan.jobs(mode) if job["arch"] == cpu]
                for group in expected:
                    self.assertEqual(grouped.count(group), int(mode == "full"))

    def test_swift_direct_and_forwarded_are_separate_results(self):
        for case, path in (("swift", plan.DIRECT), ("swift-external", plan.VIA_COLLECTOR)):
            passed = [r for r in plan.coverage({("arm64", case): "passed"}) if r["state"] == "passed"]
            self.assertEqual(
                {(r["path"], r["signal"]) for r in passed}, {(path, s) for s in plan.SIGNALS.values()}
            )
            self.assertTrue(all(r["arch"] == "arm64" and r["deployment"] == "vm" for r in passed))

    def test_anonymous_swift_must_not_receive_the_relay_credential(self):
        service = {"name": "checkout", "namespace": "orders", "environment": "lab", "serviceInstanceId": "one"}
        block = "unset OTEL_EXPORTER_OTLP_HEADERS\n" + workload.CLEAR_OVERRIDES
        block += """export OTEL_EXPORTER_OTLP_ENDPOINT='http://127.0.0.1:4318'
export OTEL_EXPORTER_OTLP_PROTOCOL='http/protobuf'
export OTEL_SERVICE_NAME=checkout
export OTEL_RESOURCE_ATTRIBUTES='service.namespace=orders,deployment.environment.name=lab,service.instance.id=one'"""

        def read(value, token="", framework="swift"):
            return workload.exported(value, service, token, False, framework, anonymous=True)

        self.assertNotIn("OTEL_EXPORTER_OTLP_HEADERS", read(block))
        for wrong in [
            block.partition("\n")[2],
            " " + block,
            block.replace("unset ", "unset  "),
            block.replace("unset ", "unset -v "),
            block.partition("\n")[2] + "\nunset OTEL_EXPORTER_OTLP_HEADERS",
            "unset OTEL_EXPORTER_OTLP_HEADERS\n" + block,
            block.replace("4318", "19480/api/otlp"),
            block + "\nexport OTEL_EXPORTER_OTLP_HEADERS=anything",
            block.replace("orders", "extra"),
        ]:
            with self.assertRaises(ValueError):
                read(wrong)
        with self.assertRaises(ValueError):
            read(block, "example")
        with self.assertRaises(ValueError):
            read(block, framework="java")

    def test_full_matrix_has_architecture_specific_downloads(self):
        for job in plan.jobs("full"):
            group = job["group"]
            arch = job["arch"]
            for target in ("build", group):
                for name, digest in assets.expected(arch, target).items():
                    pin = assets.pin(name, arch)
                    self.assertTrue(pin["url"].startswith("https://"))
                    self.assertRegex(digest, r"^[a-f0-9]{128}$" if "sha512" in pin else r"^[a-f0-9]{64}$")
            if arch == "amd64":
                self.assertNotIn(group, {"logs", "relay", "cpp", "rust", "ruby", "swift", "elixir"})

    def test_native_executables_are_bound_to_the_archived_artifacts(self):
        for name in (
            "greptime",
            "contrib",
            "jre",
            "nginx",
            "fluent-bit",
            "fluentd",
            "logstash",
            "vector",
        ):
            for arch, item in assets.LOCK[name].items():
                with self.subTest(name=name, arch=arch):
                    self.assertRegex(item["executableSha256"], r"^[a-f0-9]{64}$")
                    self.assertNotEqual(item["executableSha256"], item.get("sha256"))
                    other = "amd64" if arch == "arm64" else "arm64"
                    if other in assets.LOCK[name]:
                        self.assertNotEqual(
                            item["executableSha256"], assets.pin(name, other)["executableSha256"]
                        )

    def test_missing_architecture_transport_or_restart_is_not_inherited(self):
        results = {
            ("arm64", "file"): "passed",
            ("amd64", "permission"): "passed",
            ("arm64", "contrib-http"): "passed",
        }
        self.assertFalse(any(r["state"] == "passed" for r in plan.coverage(results)))
        results["arm64", "permission"] = "passed"
        results["arm64", "contrib-grpc"] = "passed"
        passed = [r for r in plan.coverage(results) if r["state"] == "passed"]
        self.assertEqual({"hertzbeat_file_logs", "opentelemetry_collector"}, {r["recipe"] for r in passed})
        self.assertEqual({("arm64", "vm")}, {(r["arch"], r["deployment"]) for r in passed})
        self.assertEqual(len(passed), 4)

    def test_all_signals_share_neither_release_status_nor_transport_evidence(self):
        result = {
            (cpu, key): "passed"
            for cpu in plan.RUNNERS
            for cases in plan.groups(cpu).values()
            for key in cases
        }
        rows = list(plan.coverage(result))
        self.assertEqual(len(rows), len(plan.PATHS) * 3 * 3 * 2)
        self.assertEqual(
            len(rows), len({(r["recipe"], r["path"], r["signal"], r["deployment"], r["arch"]) for r in rows})
        )
        self.assertFalse(
            any(r["state"] == "passed" and (r["deployment"] != "vm" or "preview" in r["recipe"]) for r in rows)
        )

        def route(recipe, cpu, signal):
            return next(
                r["state"]
                for r in rows
                if (r["recipe"], r["arch"], r["signal"], r["deployment"]) == (recipe, cpu, signal, "vm")
            )

        self.assertEqual(route("nginx", "amd64", "logs"), "preview-not-run")
        self.assertEqual(route("go_go_generic_sdk", "amd64", "logs"), "preview-only")
        self.assertEqual(route("elixir_sdk", "arm64", "logs"), "unsupported-signal")
        self.assertEqual(route("generic_generic_sdk_preview", "arm64", "logs"), "preview-generic")
        self.assertEqual(route("go_ebpf_preview", "arm64", "traces"), "preview-kernel")


class EvidenceTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.base = Path(directory.name)
        self.tags = ["hb-12345678-001", "hb-12345678-002"]


    def test_service_processes_must_match_the_greptime_and_bundled_jre_executables(self):
        identity = {k: "test" for k in ("sha", "source", "required", "runner", "machine")}
        identity["arch"] = "arm64"
        build = {**identity, "index": "app"}
        service = {
            "greptime": versions.GREPTIME,
            "index": build["index"],
            "greptimeSHA256": assets.pin("greptime", "arm64")["executableSha256"],
            "managerJavaSHA256": assets.pin("jre", "arm64")["executableSha256"],
        }
        save(self.base / "source.json", identity)
        save(self.base / "downloads.json", assets.expected("arm64", "critical"))
        save(self.base / "inventory.json", plan.browser_cases())
        with patch.object(proof, "catalog_gaps", return_value=[]):
            save(self.base / "services.json", service)
            proof.check_installation(self.base, build, "critical")
            for key in ("greptimeSHA256", "managerJavaSHA256"):
                save(self.base / "services.json", {**service, key: "f" * 64})
                with self.subTest(field=key), self.assertRaises(ValueError):
                    proof.check_installation(self.base, build, "critical")

    def test_guide_links_to_the_actual_native_distribution_only_for_hybrid(self):
        filename = "apache-hertzbeat-collector-2.0.0-bin-linux_arm64.tar.gz"
        other = filename.replace("arm64", "amd64")
        build = {"archives": [filename]}
        guide = {"steps": {"archive": filename}, "platform": "linux_arm64"}
        proof.check_guide_package(proof.CASES["otlp"], guide, build)
        with self.assertRaises(ValueError):
            proof.check_guide_package(proof.CASES["otlp"], guide, {"archives": [other]})
        with self.assertRaises(ValueError):
            proof.check_guide_package(proof.CASES["contrib-http"], guide, build)
        guide["steps"]["archive"] = other
        with self.assertRaises(ValueError):
            proof.check_guide_package(proof.CASES["otlp"], guide, {"archives": [other]})

    def test_fluentd_relay_checks_the_package_ruby_and_reported_gem_version(self):
        tag = self.tags[0]
        pin = assets.pin("fluentd", "arm64")
        self.assertEqual(
            pin["url"],
            "https://packages.treasuredata.com/6/ubuntu/noble/pool/contrib/f/fluent-package/"
            "fluent-package_6.1.1-1_arm64.deb",
        )
        self.assertEqual(assets.expected("arm64", "relay")["fluentd"], pin["sha256"])
        contrib = proof.executable("contrib", "arm64")
        save(self.base / f"{tag}-contrib.json", {
            "pid": 10, "exe": "otelcol-contrib", "hasRelayToken": True, "sha256": contrib,
        })

        def verify(case, digest=pin["executableSha256"], version="fluentd 1.20.1", guide="1.20.1"):
            save(self.base / f"{tag}-sender.json", {"pid": 11, "exe": "ruby", "sha256": digest})
            save(self.base / f"{tag}-guide.json", {"versions": [["Fluentd", guide]]})
            save(self.base / f"{tag}-cursor.json", {"version": version, "rows": ["first", "second"]})
            proof.validate_client(self.base, tag, case, "arm64", proof.CASES[case], [])

        for case in ("fluentd-http", "fluentd-grpc"):
            verify(case)
            for change in ({"digest": pin["sha256"]}, {"version": "fluentd 1.20.10"}, {"guide": "wrong"}):
                with self.subTest(case=case, change=change), self.assertRaises(ValueError):
                    verify(case, **change)

    def test_contrib_command_archive_and_executable_are_separately_bound_to_the_guide(self):
        pin = assets.pin("contrib", "arm64")
        command = "b" * 64
        guide = {"hashes": {"install_contrib": command}}
        install = {
            "command": command,
            "url": pin["url"],
            "archive": pin["sha256"],
            "executable": pin["executableSha256"],
            "mode": 0o700,
            "version": "0.167.0",
        }
        proof.check_contrib_install(guide, install, "arm64")
        for key in install:
            with self.assertRaises(ValueError):
                proof.check_contrib_install(guide, {**install, key: "changed"}, "arm64")
        with self.assertRaises(ValueError):
            proof.check_contrib_install(guide, install, "amd64")

    def test_contrib_rejects_plausible_but_unverified_process_digests(self):
        tag = self.tags[0]
        route = next(r for r in plan.ROUTES if r.source == "opentelemetry_collector")
        save(self.base / f"{tag}-send-http.json", {"wire": "http"})

        def verify(digest):
            proc = {"pid": 8, "exe": "otelcol-contrib", "hasRelayToken": True, "sha256": digest}
            save(self.base / f"{tag}-contrib.json", proc)
            proof.validate_client(self.base, tag, "contrib-http", "arm64", route, set())

        pin = assets.pin("contrib", "arm64")
        verify(pin["executableSha256"])
        for wrong in ("0" * 64, pin["sha256"], assets.pin("contrib", "amd64")["executableSha256"]):
            with self.subTest(digest=wrong), self.assertRaises(ValueError):
                verify(wrong)

    def test_recorded_versions_must_match_the_actual_guide_and_architecture(self):
        dotnet = {
            "agent": "1.20.0",
            "runtime": "Microsoft.AspNetCore.App 10.0.16",
            "archive": assets.pin("dotnet-agent", "arm64")["sha256"],
        }
        proof.check_versions("dotnet", "arm64", "http", dotnet)
        for framework, changed in [
            ("dotnet", {**dotnet, "agent": "0.0.1"}),
            ("dotnet", {**dotnet, "archive": assets.pin("dotnet-agent", "amd64")["sha256"]}),
            ("go", {"runtime": "go version go1.27.5 linux/amd64", "modules": []}),
            ("swift", {"runtime": "Swift version 6.4.3", "sdk": "2.0.0"}),
            ("java", {"runtime": 'openjdk version "25.0.5.1"', "agent": "2.34.0", "agentSHA256": "0" * 64}),
            ("django", {"runtime": "Python 3.12.3", "opentelemetry-distro": "1.0.0"}),
        ]:
            with self.subTest(framework=framework), self.assertRaises(ValueError):
                proof.check_versions(framework, "arm64", "http", changed)


    def test_nginx_needs_the_exact_post_start_access_line_once(self):
        tag = self.tags[0]
        route = next(r for r in plan.ROUTES if r.source == "nginx")
        before = f'client "GET /{tag}-before HTTP/1.1" 204 0'
        access = f'client "GET /{tag}-access HTTP/1.1" 204 0'
        process = {"pid": 11, "exe": "nginx", "sha256": assets.pin("nginx", "arm64")["executableSha256"]}
        save(self.base / f"{tag}-nginx.json", process)
        save(self.base / f"{tag}-requests.json", {"before": before, "access": access})

        def verify(*lines):
            rows = [{"body": line} for line in lines]
            save(self.base / f"{tag}-received-logs-sql.json", {"rows": rows})
            proof.validate_client(self.base, tag, "nginx", "arm64", route, set())

        verify(access)
        for bad in ((), (before,), (access, access), (access, tag + "-error"), (access + " other",)):
            with self.subTest(lines=bad), self.assertRaisesRegex(ValueError, "NGINX access"):
                verify(*bad)
        save(self.base / f"{tag}-nginx.json", {**process, "exe": "other"})
        with self.assertRaisesRegex(ValueError, "client executable"):
            verify(access)

    def test_order_proof_rejects_unrelated_or_incorrect_measurements(self):
        tag = self.tags[0]
        trace_id = "3" * 32
        span_id = "2" * 16
        path = "/orders/" + tag
        sample = {"traceId": trace_id, "spanId": span_id, "marker": path, "detail": True}
        save(self.base / f"{tag}-traces-explore.json", {"sample": sample})
        attrs = {"url.full": "http://127.0.0.1" + path, "http.response.status_code": 200}
        row = {"trace_id": trace_id, "span_id": span_id, "span_attributes": attrs}
        save(self.base / f"{tag}-traces-sql.json", {"rows": [row]})
        matches = [("traces", tag), ("metrics", tag)]
        java = {
            "runtime": 'openjdk version "25.0.5.1"',
            "agent": "2.34.0",
            "agentSHA256": assets.pin("java-agent", "arm64")["sha256"],
        }
        node = {
            "runtime": "v22.24.0",
            "packageLock": "d" * 64,
            "@opentelemetry/api": "1.10.0",
            "@opentelemetry/auto-instrumentations-node": "0.84.1",
        }
        python = {
            "runtime": "Python 3.12.3",
            "opentelemetry-distro": "0.64b0",
            "opentelemetry-exporter-otlp": "1.43.0",
            "opentelemetry-instrumentation-logging": "0.64b0",
        }
        clients = {
            "java": java,
            "spring": java,
            "node": node,
            "express": {**node, "express": "5.3.0"},
            "dotnet": {
                "agent": "1.20.0",
                "runtime": "Microsoft.AspNetCore.App 10.0.16",
                "archive": assets.pin("dotnet-agent", "arm64")["sha256"],
            },
            "django": {**python, "django": "5.2.20"},
            "flask": {**python, "flask": "3.1.3"},
            "go": {
                "value": 303,
                "runtime": f"go version go{GO} linux/arm64",
                "modules": [
                    "go.opentelemetry.io/otel" + path + "@v1.48.0"
                    for path in ("", "/sdk", "/sdk/metric", "/sdk/log")
                ]
                + ["go.opentelemetry.io/contrib/exporters/autoexport@v0.73.0"],
            },
        }
        for framework, versions_seen in clients.items():
            case = framework + "-grpc"
            route = next(r for r in plan.ROUTES if case in r.cases)
            client = {
                "arch": "arm64",
                "tag": tag,
                "framework": framework,
                "protocol": "grpc",
                "traceId": trace_id,
                "versions": versions_seen,
            }
            save(self.base / f"{tag}-runtime.json", client)
            if route.source == "go":
                metric, value = "hb_order_response_size", 303
            elif route.source == "python":
                metric, value = "http_server_duration_milliseconds_count", 1
            else:
                metric, value = "http_server_request_duration_seconds_count", 1

            def verify(name, measured, case=case, route=route):
                sample = {"metric": name, "value": measured}
                save(self.base / f"{tag}-metrics-explore.json", {"sample": sample})
                proof.validate_client(self.base, tag, case, "arm64", route, matches)

            verify(metric, value)
            for bad_name, bad_value in (
                (metric.replace("server", "client") if "server" in metric else "process_cpu_time", value),
                (metric, value + 1),
                (metric, True),
            ):
                with (
                    self.subTest(framework=framework, name=bad_name, value=bad_value),
                    self.assertRaisesRegex(ValueError, "Wrong order metric"),
                ):
                    verify(bad_name, bad_value)

    def test_wrong_go_or_otel_pin_fails_closed(self):
        pins = dict(versions.REQUIRED)
        for key in ("go", "core", "contrib"):
            with self.assertRaises(ValueError):
                policy({"required": pins, "source": {**pins, key: "0.0.0"}})
        lines = ["runtime: go" + GO, "\tbuild\tGOOS=linux", "\tbuild\tGOARCH=amd64", "\tbuild\tCGO_ENABLED=0"]
        lines.extend(f"\tdep\t{name}\tv{v}" for name, v in DEPS.items())
        self.assertEqual(len(modules("\n".join(lines), "amd64")), len(DEPS))
        for modified in (
            lines[:-1],
            [*lines, "\t=>\t/tmp/unverified"],
            [s.replace("amd64", "arm64") for s in lines],
        ):
            with self.assertRaises(ValueError):
                modules("\n".join(modified), "amd64")

    def test_binary_stamp_fails_for_a_modified_or_unidentified_tree(self):
        stamp = "\tbuild\tvcs=git\n\tbuild\tvcs.modified=false\n\tbuild\tvcs.revision=" + "d" * 40
        self.assertEqual("d" * 40, versions.revision(stamp))
        for bad in ("", stamp.replace("false", "true"), stamp[:-1], stamp + "\n" + stamp):
            with self.assertRaises(ValueError):
                versions.revision(bad)

    def test_wrong_executable_and_relabelled_runner(self):
        cpu = next(k for k, v in versions.TARGETS.items() if v[0] != versions.os.uname().machine)
        with self.assertRaises(ValueError):
            elf(Path("/proc/self/exe"), cpu)
        with self.assertRaises(ValueError):
            versions.native(cpu)

    def test_hybrid_must_have_one_actual_parent_and_four_equal_digests(self):
        path, stop = self.base / "1", self.base / "2"
        guide = {
            "hashes": {"configure_source": "copy", "configure_environment": "env", "start_collector": "run"},
            "steps": {"checks": "command -v netstat"},
        }
        row = {
            "preflight": hashlib.sha256(guide["steps"]["checks"].encode()).hexdigest(),
            "wizard": "copy",
            "environment": "env",
            "launcher": "run",
            "go": 21,
            "java": 11,
            "ppid": 11,
            "native_arch": "arm64",
            "hashes": ["a"] * 4,
            "sha256": "a",
        }
        save(stop, {"stopped": True})

        def read(value):
            save(path, value)
            return proof.validate_process([path, stop], "arm64", {"fresh": {"sha256": "a"}}, guide)

        self.assertEqual(read(row), [(11, 21)])
        for wrong in (
            {"preflight": "replaced"},
            {"wizard": "edited"},
            {"environment": "changed"},
            {"launcher": "changed"},
            {"native_arch": "amd64"},
            {"hashes": ["a"] * 3 + ["b"]},
            {"ppid": 13},
            {"sha256": "b"},
        ):
            with self.assertRaises(ValueError):
                read({**row, **wrong})


    def test_rejection_requires_both_wires_a_refusal_and_empty_storage(self):
        service = {"name": self.tags[0]}
        context = {"service": service, "startedAt": 100}
        signals = {s: {"status": "waiting"} for s in proof.ALL_SIGNALS}
        facts = {"revoked": {"upstreamRefused": True, "context": context, "signals": signals}}
        for signal in signals:
            facts[f"revoked-{signal}-sql"] = {
                "rows": [],
                "empty": True,
                "range": {"start": 100, "end": 9000},
                "sample": {"signal": signal},
                "service": service,
                "sql": f"SELECT timestamp FROM samples WHERE service_name='{service['name']}'",
            }
        for wire, port in (("http", 4318), ("grpc", 4317)):
            facts["send-rejected_" + wire] = {
                "wire": wire,
                "time": 600,
                "endpoint": f"127.0.0.1:{port}",
                "sent": [{"signal": s, "sha256": "a" * 64} for s in signals],
            }
        proof.check_negative("revoked", service, facts.__getitem__)
        for key, field, value in [
            ("send-rejected_grpc", "time", 99),
            ("send-rejected_http", "wire", "grpc"),
            ("revoked-logs-sql", "rows", [{"body": "accepted"}]),
            ("revoked-traces-sql", "service", {"name": self.tags[1]}),
            ("revoked", "upstreamRefused", False),
        ]:
            data = deepcopy(facts)
            data[key][field] = value
            with self.subTest(key=key), self.assertRaises(ValueError):
                proof.check_negative("revoked", service, data.__getitem__)

    def test_reject_stale_prometheus_values_and_scrape_health_false_positives(self):
        facts = {}
        for phase, state in (("empty", 1), ("unreachable", 0)):
            facts[phase] = {
                "rows": [{"table_name": "up", "greptime_value": state}],
                "signals": {"metrics": {"status": "waiting"}},
            }
        requests = [{"path": "/metrics"}, {"path": "/metrics"}]
        for phase, value in (("business", 31), ("restarted", 73)):
            requests.append({"path": "/metrics", "value": value})
            facts[phase + "-metrics-sql"] = {"sample": {"metric": self.tags[0], "value": value}}
        facts["scrapes"] = {"metric": self.tags[0], "requests": requests}
        proof.check_scrapes(facts.__getitem__)
        for invalid in ("stale", "false-receipt", "wrong-status"):
            data = deepcopy(facts)
            if invalid == "stale":
                data["restarted-metrics-sql"]["sample"]["value"] = 31
            elif invalid == "false-receipt":
                data["empty"]["signals"]["metrics"]["status"] = "received"
            else:
                data["unreachable"]["rows"][0]["greptime_value"] = 1
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                proof.check_scrapes(data.__getitem__)

    def test_replay_and_late_records_do_not_satisfy_file_recovery(self):
        tag = self.tags[0]
        service = {"name": tag, "environment": "test", "namespace": "orders", "serviceInstanceId": "vm"}
        attrs = {
            "service.namespace": "orders",
            "deployment.environment.name": "test",
            "service.instance.id": "vm",
            "hertzbeat.workspace_id": "default",
        }
        rows = [
            {
                "body": tag + "-" + stage,
                "timestamp": ms * 1_000_000,
                "service_name": tag,
                "resource_attributes": attrs,
            }
            for stage, ms in (("initial", 210), ("offline", 420), ("resumed", 630))
        ]
        sql = f"SELECT body FROM samples WHERE service_name='{tag}'"
        facts = {
            "idle-logs-sql": {
                "rows": [],
                "sql": sql,
                "range": {"start": 100, "end": 190},
                "empty": True,
                "sample": {"signal": "logs"},
                "service": service,
            },
            "received-receipt": {"context": {"startedAt": 100}, "detectedAt": 300},
            "resumed-receipt": {"detectedAt": 500},
            "file-positions": {
                "sql": sql,
                "range": {"start": 100, "end": 700},
                "rows": rows,
                "initialSize": 0,
                "sampleBytes": len((tag + "-initial\n").encode()),
            },
        }
        proof.check_file("file", tag, service, facts.__getitem__)
        for field, value in [("initialSize", 1200), ("initialSize", None), ("sampleBytes", 0)]:
            invalid = dict(facts, **{"file-positions": dict(facts["file-positions"], **{field: value})})
            with self.subTest(field=field, value=value), self.assertRaises(ValueError):
                proof.check_file("file", tag, service, invalid.__getitem__)
        for wrong in [rows[:2], rows + [rows[0]], [*rows[:2], dict(rows[-1], timestamp=701_000_000)]]:
            facts["file-positions"]["rows"] = wrong
            with self.assertRaises(ValueError):
                proof.check_file("file", tag, service, facts.__getitem__)


    def test_directory_requires_the_matching_source_signal_and_copied_template_on_each_platform(self):
        tag = self.tags[0]
        (self.base / "screens").mkdir()
        for name in ("docker", "kubernetes", "single-file"):
            (self.base / "screens" / f"{tag}-{name}.png").touch()
        for arch in ("amd64", "arm64"):
            rows = []
            for index, route in enumerate(plan.ROUTES):
                service = f"{tag}-template-{index}"
                target = arch
                rows.append({
                    "id": route.source, "recipe": route.recipe, "platform": "linux_" + target,
                    "service": service, "signals": route.statuses(target, "vm"),
                    "stages": ["configure", "send"], "phases": {"env": "prepare"},
                    "hashes": {"env": "e" * 64}, "downloads": {},
                })
                for name in ("parameters", "guide"):
                    (self.base / "screens" / f"{service}-{name}.png").touch()
            proof.check_templates(self.base, tag, arch, rows)
            with self.assertRaises(ValueError):
                proof.check_templates(self.base, tag, arch, rows[1:])
            for field, value in (("recipe", rows[-1]["recipe"]), ("platform", "linux_mips"),
                                 ("id", "invalid"), ("service", "unrelated"), ("signals", {}),
                                 ("stages", ["configure"]), ("hashes", {}), ("downloads", {"env": "d" * 64})):
                edited = deepcopy(rows)
                edited[0][field] = value
                with self.subTest(field=field), self.assertRaises(ValueError):
                    proof.check_templates(self.base, tag, arch, edited)
            (self.base / "screens" / f"{tag}-template-0-guide.png").unlink()
            with self.assertRaises(ValueError):
                proof.check_templates(self.base, tag, arch, rows)

    def route_records(self):
        rows = []
        for route in plan.ROUTES:
            if route.source in {item["id"] for item in rows}:
                continue
            collector = {plan.HYBRID: "HertzBeat Hybrid Collector", plan.CONTRIB: "OpenTelemetry Collector Contrib"}
            paths = [route.source, collector.get(route.path), "OTLP destination (HertzBeat by default)"]
            rows.append({
                "id": route.source, "path": " → ".join(p for p in paths if p),
                "signals": [signal for k, signal in plan.SIGNALS.items() if k in route.signals.upper()],
                "bounds": {"x": 20, "y": 200, "width": 288, "height": 130},
            })
        return rows

    def test_route_proof_requires_each_receiver_signal_and_visible_hint(self):
        rows = self.route_records()
        proof.check_routes(390, {"width": 390, "checks": rows})
        syslog = next(item for item in rows if item["id"] == "syslog")
        for wrong in [
            {"path": "Syslog → HertzBeat Hybrid Collector → OTLP destination (HertzBeat by default)"},
            {"bounds": dict(syslog["bounds"], x=280)}, {"signals": ["logs", "traces"]}, {"id": "vector"},
        ]:
            evidence = {"width": 390, "checks": [{**row, **wrong} if row is syslog else row for row in rows]}
            with self.subTest(wrong=wrong), self.assertRaises(ValueError):
                proof.check_routes(390, evidence)

    def test_reject_retry_skip_missing_round_and_unasserted_action(self):
        cases = {"test": ["directory-390"]}
        save(
            self.base / "summary.json",
            {"arch": "arm64", "passed": True, "invalid": [], "expected": 2, "finished": 2},
        )
        rows = []
        for index, tag in enumerate(self.tags, 1):
            row = {"caseId": "directory-390", "round": index}
            save(self.base / f"facts/{tag}.json", {"tag": tag, **row})
            save(self.base / f"facts/{tag}-sources.json", {"width": 390})
            save(self.base / f"facts/{tag}-routes.json", {"width": 390, "checks": self.route_records()})
            (self.base / "screens").mkdir(exist_ok=True)
            (self.base / f"screens/{tag}-directory.png").touch()
            (self.base / f"screens/{tag}-syslog-route.png").touch()
            rows.append({**row, "result": "passed", "actions": [{"passed": True, "checks": 1}], "retry": 0})

        def run(items):
            save(self.base / "results.json", items)
            with patch.object(proof, "groups", return_value=cases):
                return proof.score(self.base, "arm64", "test", {})["directory-390"]

        self.assertEqual(run(rows), "passed")
        self.assertNotEqual(run(rows[:1]), "passed")
        for wrong in ({"result": "skipped"}, {"retry": 1}, {"actions": [{"checks": 0, "passed": True}]}):
            items = deepcopy(rows)
            items[-1].update(wrong)
            self.assertNotEqual(run(items), "passed")
        with self.assertRaises(ValueError):
            run(rows + rows)


    def test_six_significant_digits_do_not_replace_raw_metric_values_or_units(self):
        points = [[100, "0.195248"], [1100, "1.708668"], [2100, "1200000"]]
        cells = [
            {"at": 2100, "raw": "1200000", "text": "1.2E6 ms"},
            {"at": 1100, "raw": "1.708668", "text": "1.70867 ms"},
            {"at": 100, "raw": "0.195248", "text": "0.195248 ms"},
        ]
        operations.check_metric_cells(points, cells)
        for change in [
            {"raw": "1.708667"},
            {"at": 100},
            {"text": "1.70866 ms"},
            {"text": "1.70867 s"},
            {"text": "1.70867"},
        ]:
            with self.subTest(change=change), self.assertRaises(ValueError):
                operations.check_metric_cells(points, [cells[0], {**cells[1], **change}, cells[2]])
        with self.assertRaises(ValueError):
            operations.check_metric_cells(points, cells[1:])

    def test_order_scope_only_adds_the_log_uid_to_the_original_record(self):
        batch = {"records": [{"spanId": "ab", "traceId": "def", "logId": "ghi"}], "go": 12}
        original = {"records": [{"spanId": "ab", "traceId": "def"}], "go": 12}
        operations.check_order_source(batch, original)
        for field in ("spanId", "traceId"):
            with self.subTest(field=field), self.assertRaises(ValueError):
                modified = deepcopy(original)
                modified["records"][0][field] = "other"
                operations.check_order_source(batch, modified)

    def test_alert_group_and_single_alert_follow_the_same_trigger(self):
        # The group's ID and the single alert's ID come from different tables.
        fired = {"id": 30, "singleId": 42, "activeAt": 1_000_000, "status": "firing"}
        snapshot = {
            "alertId": 42,
            "window": {"start": 100_000, "anchor": 1_000_000, "end": 1_900_000},
        }
        outcome = {"acknowledged": 30, "resolved": 30}
        operations.alert_trigger(fired, snapshot, outcome)
        for changes in [
            {"alertId": 30},
            {"window": {"start": 110_109, "anchor": 1_010_109, "end": 1_910_109}},
            {"window": {"start": 100_000, "anchor": 1_000_000, "end": 1_900_001}},
        ]:
            with self.assertRaises(ValueError):
                operations.alert_trigger(fired, {**snapshot, **changes}, outcome)
        for key in outcome:
            with self.assertRaises(ValueError):
                operations.alert_trigger(fired, snapshot, {**outcome, key: 42})

    def test_status_filter_keeps_its_exact_span_across_reload_and_resubmission(self):
        sample = {"checkout": "shop", "namespace": "orders", "primary": "prod", "start": 100, "end": 900}
        orders = [
            {"traceId": str(i), "spanId": f"s{i}", "rootSpanId": f"r{i}", "httpStatus": 503 if i == 1 else 200}
            for i in range(5)
        ]
        original = {
            "query": {"serviceName": "shop", "serviceNamespace": "orders", "environment": "prod"},
            "window": {"start": 100, "end": 900},
            "rows": [{"traceId": x["traceId"], "spanId": x["spanId"]} for x in orders],
        }
        filtered = deepcopy(original)
        filtered["query"]["attributeFilter"] = "hertzbeat.http.status_code=503"
        filtered["rows"] = [{"traceId": orders[1]["traceId"], "spanId": orders[1]["spanId"]}]
        facts = {
            "http-applied": {"initial": filtered, "reload": deepcopy(filtered)},
            "http-restored": deepcopy(original),
        }
        operations.trace_filter(sample, orders, facts.__getitem__)
        for change in ("scope", "window", "id", "wrong-root", "restored-root", "other-span", "incomplete", "stale"):
            bad = deepcopy(facts)
            reload = bad["http-applied"]["reload"]
            if change == "scope":
                reload["query"]["environment"] = "test"
            elif change == "window":
                reload["window"]["end"] += 1
            elif change == "id":
                reload["rows"][0]["spanId"] = "unrelated"
            elif change == "wrong-root":
                reload["rows"][0]["spanId"] = orders[1]["rootSpanId"]
            elif change == "restored-root":
                bad["http-restored"]["rows"][1]["spanId"] = orders[1]["rootSpanId"]
            elif change == "other-span":
                bad["http-restored"]["rows"][1]["spanId"] = orders[0]["spanId"]
            elif change == "incomplete":
                bad["http-restored"]["rows"].pop()
            else:
                bad["http-restored"]["query"]["attributeFilter"] = "hertzbeat.http.status_code=503"
            with self.assertRaises(ValueError):
                operations.trace_filter(sample, orders, bad.__getitem__)

    def test_missing_signals_and_distinct_commits_cannot_satisfy_the_gate(self):
        tag = self.tags[0]
        save(
            self.base / f"facts/{tag}-guide.json",
            {
                "intakeProfileId": "server-direct",
                "recipe": "opentelemetry_collector",
                "platform": "linux_arm64",
                "service": {"name": tag},
                "hashes": {"example": "f" * 64},
            },
        )
        (self.base / "screens").mkdir()
        (self.base / f"screens/{tag}-guide.png").write_bytes(b"png")
        with self.assertRaisesRegex(ValueError, "signal levels"):
            proof.validate_round(self.base, "contrib-http", tag, "arm64", {})
        path = self.base / f"facts/{tag}-guide.json"
        original = proof.load(path)
        save(path, {**original, "signals": dict.fromkeys(proof.ALL_SIGNALS, "supported")})
        with self.assertRaisesRegex(ValueError, "Missing promised signal"):
            proof.validate_round(self.base, "contrib-http", tag, "arm64", {})
        for cpu in plan.RUNNERS:
            folder = self.base / f"telemetry-{cpu}-critical"
            save(folder / "result.json", {"sha": "first", "arch": cpu, "group": "critical", "passed": True})
            save(folder / "build.json", {"sha": "other", "arch": cpu})
        with self.assertRaises(ValueError):
            proof.aggregate(self.base, self.base, "critical", "first")
        matrix = json.loads((self.base / "matrix.json").read_text())
        self.assertFalse(matrix["passed"])
        self.assertEqual(len(matrix["guides"]), 56)
        self.assertFalse(any(g["state"] == "passed" for g in matrix["guides"]))
        self.assertIn("swiftRelay", (self.base / "matrix.md").read_text())
        self.assertTrue(all(r["state"] != "passed" for r in matrix["coverage"]))

    def test_focused_resource_must_open_all_three_signals_in_the_registered_deployment(self):
        batch = dict(checkout="shop", primary="canary", namespace="store", start=200, end=800)
        query = "/explore?serviceName=shop&serviceNamespace=store&environment=canary&start=200&end=800&timeZone=Asia%2FSeoul"
        record = {
            "identity": dict(entityId="21", serviceName="shop", serviceNamespace="store", deploymentEnvironment="canary"),
            "summary": dict(requestCount=5, errorCount=1),
            "destinations": [query + "&signal=" + s for s in ("traces", "logs", "metrics")],
        }
        operations.focused_signals(record, batch, "21")
        with self.assertRaises(ValueError):
            operations.focused_signals(record, batch, "22")
        for source, wrong in [
            ("canary", "prod"), ("end=800", "end=900"), ("logs", "traces"), ("store", "batch"),
            ("serviceName=shop", "serviceName=shop&serviceName=backend"), ("/explore", "/topology"),
        ]:
            bad = deepcopy(record)
            bad["destinations"][1] = bad["destinations"][1].replace(source, wrong)
            with self.subTest(source=source), self.assertRaises(ValueError):
                operations.focused_signals(bad, batch, "21")

    def test_managed_restart_must_match_registration_pid_and_availability(self):
        tag = "hb-check"
        first = {"id": 8, "pid": 201, "schema": 3, "gateway": "DISABLED"}
        stopped = {"id": 8, "status": 1, "runtimeStatus": None, "dispatchMonitorNum": 0}
        saved = {
            "collectorId": "edge-hb-check",
            "state": "unavailable",
            "capabilities": [],
            "otlpHttpEndpoint": None,
            "otlpGrpcEndpoint": None,
        }
        facts = {
            "collector": {"first": first, "next": {**first, "pid": 301}, "stopped": stopped},
            "intake": {"available": ["server-direct"], "saved": saved},
        }
        pairs = [(200, 201), (300, 301)]
        operations.collector(tag, facts.__getitem__, pairs)
        for key, changed in [
            ("first", {"pid": 301}),
            ("next", {"id": 9}),
            ("first", {"schema": 2}),
            ("stopped", {"dispatchMonitorNum": 1}),
            ("stopped", {"runtimeStatus": first}),
        ]:
            bad = deepcopy(facts)
            bad["collector"][key].update(changed)
            with self.subTest(changed=changed), self.assertRaises(ValueError):
                operations.collector(tag, bad.__getitem__, pairs)
        facts["intake"]["available"].append("collector:edge-hb-check")
        with self.assertRaises(ValueError):
            operations.collector(tag, facts.__getitem__, pairs)

    def test_incomplete_operation_proof_is_never_a_pass(self):
        tag = self.tags[0]
        path = self.base / f"facts/{tag}-session.json"
        session = {
            "returnPath": "/settings/system?from=" + tag,
            "authenticated": False,
            "denied": 401,
            "path": "/passport/login",
        }
        save(path, session)

        def verify():
            proof.validate_round(self.base, "session-roundtrip", tag, "arm64", {})

        with self.assertRaises(FileNotFoundError):
            verify()
        (self.base / "screens").mkdir()
        (self.base / f"screens/{tag}-unlocked.png").write_bytes(b"png")
        verify()
        for field, wrong in (("denied", 200), ("authenticated", True), ("returnPath", "/settings/system")):
            save(path, {**session, field: wrong})
            with self.assertRaises(ValueError):
                verify()

    def test_pager_must_fit_the_phone_screen(self):
        box = {"width": 141, "height": 32, "x": 16, "y": 730}
        page = {
            "viewport": {"width": 390, "height": 844},
            **dict.fromkeys(("size", "current", "total", "previous", "next"), box),
        }
        operations.pager_viewport(page)
        for name, bad in (
            ("previous", {"x": -22}),
            ("next", {"x": 260}),
            ("current", {"height": 88}),
            ("size", {"y": 860}),
            ("total", {"width": 0}),
        ):
            with self.subTest(name=name), self.assertRaises(ValueError):
                operations.pager_viewport({**page, name: {**box, **bad}})

    def test_topology_needs_the_matching_parent_before_the_window(self):
        trace = "a" * 32
        caller = "cart-checkout-01"
        calls = {
            "start": 30001,
            "primary": "pages-checkout",
            "namespace": "shop",
            "records": [{"traceId": trace, "caller": caller}],
        }
        by_id = {trace: {"parent_span_id": "a" * 16}}
        attrs = {
            "service.namespace": "shop",
            "deployment.environment.name": "pages-checkout",
            "service.instance.id": caller + "-pages-checkout",
            "hertzbeat.workspace_id": "default",
        }
        row = {
            "timestamp": 30000999999,
            "service_name": caller,
            "trace_id": trace,
            "span_id": "a" * 16,
            "span_name": "POST /checkout",
            "resource_attributes": attrs,
        }
        parent = {"sql": "SELECT timestamp FROM hertzbeat_otlp_traces WHERE ...", "rows": [row]}
        proof.check_caller_parent(calls, by_id, parent)
        for change in (
            {"timestamp": 30001000000},
            {"trace_id": "b" * 32},
            {"span_id": "b" * 16},
            {"service_name": "another-cart"},
            {"resource_attributes": {**attrs, "hertzbeat.workspace_id": "another"}},
        ):
            with self.subTest(change=change), self.assertRaises(ValueError):
                proof.check_caller_parent(calls, by_id, {**parent, "rows": [{**row, **change}]})
        with self.assertRaises(ValueError):
            proof.check_caller_parent(calls, by_id, {**parent, "rows": []})

    def test_topology_pagination_keeps_the_same_scope_callers_and_spans(self):
        orders = [
            {"caller": f"cart-checkout-{i:02d}", "traceId": f"{i:032x}", "spanId": f"{i:016x}"}
            for i in range(1, 27)
        ]
        calls = {
            "checkout": "checkout",
            "namespace": "shop",
            "primary": "prod",
            "start": 1000,
            "end": 2000,
            "records": orders,
        }
        scope = {"namespace": "shop", "environment": "prod"}
        facts = {}
        for name, index, n in (("first", 0, 25), ("last", 1, 25), ("larger", 0, 50), ("reload", 0, 50)):
            params = {
                "depth": "1",
                "sourceKind": "all",
                "environment": "prod",
                "start": "1000",
                "end": "2000",
                "pageIndex": str(index),
                "pageSize": str(n),
            }
            page = orders[index * n : (index + 1) * n]
            graph = {
                "partial": n == 25,
                "edgePage": {
                    "pageIndex": index,
                    "pageSize": n,
                    "totalElements": 26,
                    "hasNext": name == "first",
                },
                "nodes": [{"id": "server", "entityName": "checkout", **scope}]
                + [{"id": row["caller"], "entityName": row["caller"], **scope} for row in page],
                "edges": [
                    {
                        "sourceNodeId": row["caller"],
                        "targetNodeId": "server",
                        "relationSource": "otlp-trace-call",
                        "sampleTraceId": row["traceId"],
                        "sampleSpanId": row["spanId"],
                        "redMetrics": {"requestCount": 1, "errorCount": 0},
                    }
                    for row in page
                ],
            }
            facts["edges-" + name] = {"url": params.copy(), "request": params.copy(), "graph": graph}
        operations.edge_pages(calls, facts.__getitem__)
        for change in ("repeat", "caller", "environment", "url", "request", "span", "count", "reload"):
            bad = deepcopy(facts)
            item = bad["edges-last"]
            if change == "repeat":
                item["graph"]["nodes"][1] = bad["edges-first"]["graph"]["nodes"][1]
                item["graph"]["edges"][0] = bad["edges-first"]["graph"]["edges"][0]
            elif change == "caller":
                item["graph"]["nodes"][1]["entityName"] = "another-service"
            elif change == "environment":
                item["graph"]["nodes"][0]["environment"] = "test"
            elif change in ("url", "request"):
                item[change]["start"] = "800"
            elif change == "span":
                item["graph"]["edges"][0]["sampleSpanId"] = "another-span"
            elif change == "count":
                item["graph"]["edgePage"]["totalElements"] = 27
            else:
                bad["edges-reload"]["graph"]["edges"].pop()
            with self.subTest(change=change), self.assertRaises(ValueError):
                operations.edge_pages(calls, bad.__getitem__)

    def test_an_old_explore_replace_must_not_undo_the_return_to_services(self):
        record = {
            "observed": "/observability/services?start=1000&end=2000&environment=prod",
            "landed": "/observability/services?environment=prod&end=2000&start=1000",
            "transitions": ["/explore", "/observability/services"],
        }
        operations.service_return(record)
        for failure in [
            {"landed": record["observed"].replace("prod", "test")},
            {"landed": record["observed"].replace("/observability/services", "/explore")},
            {"transitions": record["transitions"] + ["/explore"]},
            {"transitions": []},
        ]:
            with self.assertRaisesRegex(ValueError, "Lost service scope"):
                operations.service_return({**record, **failure})

    def test_package_navigation_rejects_a_missing_tab_or_wrong_service(self):
        tag = "hb-check"
        current = ["/observability/integration"]
        current += ["/settings/notifications/" + tab for tab in ("receivers", "templates", "rules")]
        current += [f"/explore?signal={signal}&serviceName={tag}" for signal in ("metrics", "logs", "traces")]
        visits = [dict(url=url, status=200, destination=url) for url in current]
        visits[1]["destination"] += "?pageIndex=0&pageSize=8"
        visits[2]["destination"] += "?preset=true&pageIndex=0&pageSize=8"
        visits[3]["destination"] += "?pageIndex=0&pageSize=8"
        operations.navigation(tag, lambda _: visits)
        for bad in [
            [visits[0], dict(visits[1], destination=current[1]), *visits[2:]],
            [*visits[:2], dict(visits[2], destination=current[2] + "?preset=false&pageIndex=0&pageSize=8"), *visits[3:]],
            [*visits[:3], dict(visits[3], destination=visits[3]["destination"] + "&pageIndex=2"), *visits[4:]],
            visits[:-1], visits + [visits[0]], visits[:1] + visits[2:],
            [*visits[:-1], dict(visits[-1], status=401)],
            [*visits[:-1], dict(visits[-1], destination=current[-2])],
            [*visits[:-1], dict(visits[-1], destination=current[-1] + "&serviceName=other")],
            [*visits[:-1], dict(visits[-1], destination="https://outside.invalid" + current[-1])],
            [*visits[:-1], dict(visits[-1], destination=current[-1] + "#other")],
        ]:
            with self.subTest(records=bad), self.assertRaises(ValueError):
                operations.navigation(tag, lambda _: bad)
        with self.assertRaises(ValueError):
            operations.navigation("wrong-service", lambda _: visits)

    def test_same_claimed_lock_on_an_older_branch_still_fails(self):
        version = {**versions.REQUIRED, "go": "1.26.12"}
        with self.assertRaisesRegex(ValueError, "lock"):
            policy({"source": version, "required": version})

    def test_different_archive_invalidates_the_shard_even_with_a_green_result(self):
        revision = "e" * 40
        for arch in plan.RUNNERS:
            report = self.base / f"telemetry-{arch}-critical"
            save(report / "source.json", {"sha": revision, "arch": arch})
            save(
                report / "result.json",
                {
                    "arch": arch,
                    "group": "critical",
                    "passed": True,
                    "sha": revision,
                    "cases": {name: "passed" for name in plan.groups(arch)["critical"]},
                },
            )
            save(self.base / f"telemetry-build-{arch}/build.json", {"inputs": {"runtime": "first"}})
            save(report / "build.json", {"inputs": {"runtime": "second"}})
        with (
            patch.object(proof, "score", side_effect=AssertionError("wrong input was scored")),
            self.assertRaises(ValueError),
        ):
            proof.aggregate(self.base, self.base, "critical", revision)
        matrix = proof.load(self.base / "matrix.json")
        self.assertEqual({value for job in matrix["jobs"] for value in job["cases"].values()}, {"unverified"})
        self.assertEqual(len(matrix["coverage"]) + 1, len((self.base / "matrix.csv").read_text().splitlines()))

    def test_version_blocked_and_unexecuted_remain_distinct(self):
        revision = "c" * 40
        folder = self.base / "telemetry-arm64-critical"
        ident = {"arch": "arm64", "sha": revision}
        save(folder / "result.json", {**ident, "group": "critical", "passed": False})
        save(folder / "source.json", {**ident, "source": {"go": "0.0.0"}, "required": versions.REQUIRED})
        with self.assertRaises(ValueError):
            proof.aggregate(self.base, self.base, "critical", revision)
        matrix = proof.load(self.base / "matrix.json")
        states = {job["arch"]: set(job["cases"].values()) for job in matrix["jobs"]}
        self.assertEqual(states, {"arm64": {"blocked-version"}, "amd64": {"missing"}})
        self.assertFalse(any(row["state"] == "passed" for row in matrix["coverage"]))

    def test_host_opens_both_metrics_in_each_jvm_session_through_the_catalog(self):
        records = {}
        for phase in ("initial", "resumed"):
            for extra, metric, value in (
                ("", "system_cpu_logical_count", 8),
                ("-memory", "system_memory_usage_bytes", 4096),
            ):
                records[phase + extra + "-metrics-explore"] = {
                    "href": "/explore?signal=metrics",
                    "sample": {"metric": metric, "value": value},
                    "range": {
                        "start": 1000 if phase == "initial" else 4000,
                        "end": 2000 if phase == "initial" else 5000,
                    },
                }

        proof.check_host_metrics(records.__getitem__)
        for key in records:
            for changes in (
                {"href": "/explore?query=system_network_connections"},
                {"sample": {"metric": "system_network_connections", "value": 8}},
                {"sample": {**records[key]["sample"], "value": 0}},
                {"range": {"start": 500, "end": 8000}},
            ):
                wrong = {**records, key: {**records[key], **changes}}
                with self.subTest(key=key, changes=changes), self.assertRaises(ValueError):
                    proof.check_host_metrics(wrong.__getitem__)

    def test_receipt_sql_and_explore_must_identify_the_same_sample(self):
        service = {
            "name": "checkout",
            "namespace": "orders",
            "environment": "test",
            "serviceInstanceId": "node-1",
        }
        guide = {
            "service": service,
            "intakeProfileId": "server-direct",
            "recipe": "hertzbeat_prometheus",
            "platform": "linux_amd64",
        }
        context = {
            "service": service,
            "recipeId": guide["recipe"],
            "environment": "vm",
            "platform": guide["platform"],
            "intakeProfileId": "server-direct",
            "startedAt": 1000,
            "windowEndAt": 121000,
        }
        receipt = {
            "detectedAt": 2000,
            "context": context,
            "signals": {"metrics": {"status": "received", "lastReceivedAt": 1500}},
        }
        scope = (
            "serviceName=checkout&serviceNamespace=orders&environment=test&instance=node-1&start=1000&end=2000"
        )
        common = {
            "sample": {"signal": "metrics", "metric": "requests", "value": 37},
            "range": {"start": 1000, "end": 2000},
            "service": service,
        }
        explore = {
            **common,
            "status": 200,
            "sha256": "1" * 64,
            "href": "/explore?signal=metrics&intakeProfileId=server-direct&" + scope,
            "query": "/api/ingestion/otlp/metrics/console?query=requests&temporalAggregation=rollup_samples:raw&" + scope,
        }
        row = {
            "service_name": "checkout",
            "service_namespace": "orders",
            "deployment_environment_name": "test",
            "service_instance_id": "node-1",
            "hertzbeat_workspace_id": "default",
            "greptime_timestamp": 1500,
            "greptime_value": 37,
        }
        sql = {
            **common,
            "empty": False,
            "latest": 1500,
            "rows": [row],
            "sql": "SELECT * FROM \"requests\" WHERE service_name='checkout'",
        }
        file = self.base / "facts/one-metrics-explore.json"
        (self.base / "screens").mkdir()
        (self.base / "screens/one-metrics.png").write_bytes(b"png")

        def check(browser=explore, stored=sql, report=receipt):
            save(file, browser)
            save(self.base / "facts/one-metrics-sql.json", stored)
            save(self.base / "facts/one-receipt.json", report)
            return proof.validate_readback(self.base, file, guide)

        with self.assertRaises(ValueError):
            check()
        self.assertEqual(
            ("metrics", "one"), check(browser={**explore, "href": explore["href"] + "&query=requests"})
        )
        (self.base / "screens/one-metrics-catalog.png").write_bytes(b"png")
        self.assertEqual(("metrics", "one"), check())
        for control in ("", "rollup_auto_weighted_v1:raw", "rollup_samples:raw&temporalAggregation=raw"):
            with self.subTest(control=control), self.assertRaises(ValueError):
                check(browser={**explore, "query": explore["query"].replace("rollup_samples:raw", control)})
        for query in ("other", "requests&query=another", ""):
            with self.subTest(handoff=query), self.assertRaises(ValueError):
                check(browser={**explore, "href": explore["href"] + "&query=" + query})
        with self.assertRaises(ValueError):
            check(browser={**explore, "href": explore["href"].replace("server-direct", "external-none")})
        with self.assertRaises(ValueError):
            check(report={**receipt, "context": {**context, "intakeProfileId": "external-none"}})
        for key, wrong in {
            "greptime_value": 38,
            "greptime_timestamp": 1501,
            "service_instance_id": "node-2",
            "deployment_environment_name": "prod",
            "service_namespace": "billing",
            "hertzbeat_workspace_id": "other",
            "service_name": "another",
        }.items():
            with self.subTest(field=key), self.assertRaises(ValueError):
                check(stored={**sql, "rows": [{**row, key: wrong}]})
        for original, replacement in (
            ("orders", "other"),
            ("end=2000", "end=2001"),
            ("requests", "another"),
            ("/console", "/unrelated"),
            ("environment=test", "environment=test&environment=prod"),
        ):
            with self.subTest(replacement=replacement), self.assertRaises(ValueError):
                check(browser={**explore, "query": explore["query"].replace(original, replacement)})
        with self.assertRaises(ValueError):
            check(report={**receipt, "signals": {"metrics": {"status": "waiting"}}})
        with self.assertRaises(ValueError):
            check(report={**receipt, "detectedAt": 1600})
        save(self.base / "facts/one-refreshed-metrics-receipt.json", receipt)
        save(self.base / "facts/one-refreshed-metrics-sql.json", sql)
        old_sql = {**sql, "range": {"start": 1000, "end": 1600}}
        old_receipt = {**receipt, "detectedAt": 1600}
        self.assertEqual(("metrics", "one"), check(stored=old_sql, report=old_receipt))
        with self.assertRaises(ValueError):
            check(stored=old_sql, report={**old_receipt, "context": {**context, "startedAt": 999}})
        with self.assertRaises(ValueError):
            check(stored=old_sql, report={**old_receipt, "signals": {"metrics": {"status": "waiting"}}})
        with self.assertRaises(ValueError):
            check(stored={**old_sql, "sample": {**common["sample"], "value": 36}}, report=old_receipt)
        with self.assertRaises(ValueError):
            check(stored=old_sql, report={**old_receipt, "detectedAt": 2010})

    def test_partial_trace_must_cross_a_real_poll_and_keep_the_same_check(self):
        partial = {"context": {"startedAt": 1000}, "detectedAt": 2000}
        trace = {"range": {"start": 1000, "end": 8000}, "beforeClickEnd": 5000}
        refreshed = {
            "context": partial["context"],
            "detectedAt": 8000,
            "signals": {"metrics": {"status": "waiting"}},
        }
        proof.check_polling_handoff(partial, refreshed, trace)
        for end in (1999, 8000, 8001):
            with self.subTest(end=end), self.assertRaises(ValueError):
                proof.check_polling_handoff(partial, refreshed, {**trace, "beforeClickEnd": end})
        for change in (
            {"context": {"startedAt": 1001}},
            {"detectedAt": 7999},
            {"signals": {"metrics": {"status": "received"}}},
        ):
            with self.subTest(change=change), self.assertRaises(ValueError):
                proof.check_polling_handoff(partial, {**refreshed, **change}, trace)

    def test_only_typed_diagnostics_escape_private_logs(self):
        path = self.base / "manager/private.log"
        path.parent.mkdir()
        path.write_text("authorization: Bearer private\nClassNotFoundException: private details")
        proof.failure_report(self.base, ["run=failure"])
        self.assertEqual(
            "run failure\nmanager ClassNotFoundException x 1\n", (self.base / "proof/failure.log").read_text()
        )
        with self.assertRaises(ValueError):
            proof.failure_report(self.base, ["run=Bearer private"])

    def test_do_not_export_secrets_or_raw_logs(self):
        path = self.base / "browser"
        path.mkdir()
        (path / "private.log").write_text("private")
        save(path / "results.json", {"unsafe": "Bearer hidden"})
        with self.assertRaises(ValueError):
            proof.export(path, self.base / "safe", self.base)
        self.assertFalse(list((self.base / "safe").rglob("*")))
