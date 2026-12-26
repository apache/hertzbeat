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

"""Synthetic files for testing rejection only. The release jobs must produce real browser and SQL evidence."""

import json
import tempfile
import unittest
from pathlib import Path
from urllib.parse import urlencode

import proof
import project_native
import sdk
import sdk_project
import sdk_project_proof as project
from versions import save, sha
from workload import digest

TAG = "hb-unit"
PROJECT = TAG + "-project"
RESTART = PROJECT + "-restart"
SWITCH = PROJECT + "-direct"
SERVICE = {"name": PROJECT, "namespace": "orders", "environment": "canary", "serviceInstanceId": "worker-1"}
SCOPE = {"serviceName": PROJECT, "serviceNamespace": "orders", "environment": "canary", "instance": "worker-1"}


def records(trace, stamp, service_name=PROJECT):
    common = {
        "timestamp": stamp * 1_000_000, "trace_id": trace, "span_id": trace[:16], "service_name": service_name,
        "resource_attributes": {
            "service.namespace": "orders", "deployment.environment.name": "canary",
            "service.instance.id": "worker-1", "hertzbeat.workspace_id": "default",
        },
    }
    return {
        "traces": {
            "sample": {"signal": "traces", "traceId": trace, "marker": "reserveStock"},
            "rows": [{**common, "span_name": "reserveStock"}],
        },
        "logs": {
            "sample": {"signal": "logs", "traceId": trace, "marker": "Started reserveStock"},
            "rows": [{**common, "body": "Started reserveStock"}],
        },
        "metrics": {
            "sample": {"signal": "metrics", "metric": "hertzbeat_operation_calls_total", "value": 1},
            "rows": [{
                "greptime_timestamp": stamp, "greptime_value": 1, "service_name": service_name,
                "service_namespace": "orders", "deployment_environment_name": "canary",
                "service_instance_id": "worker-1", "hertzbeat_workspace_id": "default",
            }],
        },
    }


class ProjectProofTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        (self.root / "screens").mkdir()

    def emit(self, case, tag, arch="arm64"):
        restart, anonymous = tag == RESTART, case == "swift-external"
        route = proof.CASES[case]
        name = route.source
        module = project_native if name in project_native.ENTRY else sdk_project
        grpc = case == "go-grpc"
        transport = "grpc" if grpc else "http_protobuf"
        platform = "linux_" + arch
        profile = "external-none" if anonymous else "server-direct"
        endpoint = "http://127.0.0.1:" + ("4318" if anonymous else "19487" if grpc else "19480/api/otlp")
        source = "C++" if name == "cpp" else name.capitalize()
        if anonymous:
            source += " → existing OpenTelemetry Collector"
        credential = "anonymous" if anonymous else "existing" if restart else "confirmed"
        service = {**SERVICE, "name": SWITCH if tag == SWITCH else PROJECT}
        start = {PROJECT: 1000, SWITCH: 1500, RESTART: 2000}[tag]
        window = {"start": start, "end": start + 100}
        signals = route.statuses(arch, "vm")
        missing = [s for s in ("metrics", "logs", "traces") if signals[s] != "unsupported"]
        launch = {"mode": "script", "target": "bin/run-orders.sh"} if restart else {"mode": "integrate"}
        if case == "cpp" and not restart:
            launch["target"] = "inventory-api"
        script = sdk_project.original_script(module.ENTRY[name])
        launcher = script
        hashes = {"configure_exporter": ("b" if tag == SWITCH else "a") * 64}
        if restart:
            snippet = f'otel_dir="$HOME/.config/hertzbeat/{PROJECT}/aaaaaaaaaaaaaaaa"\n. "$otel_dir/otel.env"'
            launcher = script.replace("\nexec ", "\n" + snippet + "\nexec ")
            hashes.update(configure_private_file="d" * 64, configure_launcher=digest(snippet),
                          send_launch=digest("./bin/run-orders.sh"))
        else:
            hashes.update(module.PINS[name])
        files = {} if restart else project.FILES[name]
        help_text = "Check the selected application"
        steps = {
            "credential": credential, "protectedIds": [] if anonymous else ["configure_exporter"],
            "archive": None, "key": route.guide_key, "startHint": help_text, "prepare": help_text, "send": help_text,
            "navigation": ["configure", "send"] if restart else ["project", "configure", "send"],
            "help": {"missing": missing, "source": help_text, "causes": proof.guidance.CAUSES},
            "files": files, "downloads": {k: hashes[k] for k in files},
            "phases": {k: "send" if k == "send_launch" else "prepare" for k in hashes},
            "destination": {"route": source + " → HertzBeat Server", "transport": transport,
                            "endpoint": endpoint, "copied": endpoint, "refreshed": True},
        }
        context = {
            "service": service, "recipeId": route.recipe, "environment": "vm", "platform": platform,
            "intakeProfileId": profile, "startedAt": start, "windowEndAt": start + 120_000,
        }
        guide = {
            "platform": platform, "recipe": route.recipe, "intakeProfileId": profile, "service": service,
            "steps": steps, "signals": signals, "setup": {"transport": transport, "launch": launch},
            "hashes": hashes,
        }
        if name == "go":
            versions = {"runtime": f"go version go{proof.GO} linux/{arch}", "modules": [
                "go.opentelemetry.io/otel@v1.48.0", "go.opentelemetry.io/otel/sdk@v1.48.0",
                "go.opentelemetry.io/otel/sdk/metric@v1.48.0", "go.opentelemetry.io/otel/sdk/log@v1.48.0",
                "go.opentelemetry.io/contrib/exporters/autoexport@v0.73.0",
            ]}
        else:
            prefix = "Erlang/OTP 29 " if name == "elixir" else ""
            versions = {"runtime": prefix + sdk.VERSIONS[name], "sdk": sdk.SDK[name]}
        runtime = {
            "arch": arch, "framework": name, "tag": service["name"], "protocol": "grpc" if grpc else "http/protobuf",
            "anonymous": anonymous, "versions": versions,
            "commands": hashes, "entry": module.ENTRY[name],
            "original": project_native.original_hash(name) if name in project_native.ENTRY else sha(module.ORIGINAL[name]),
            "output": "reserved 1, remaining 2", "program": "f" * 64, "script": restart, "cleanRestart": restart,
            "launcher": digest(launcher), "originalLauncher": digest(script),
            "preparedAt": start - 20, "launchedAt": start + 20,
        }
        if tag == SWITCH:
            runtime["switchProfile"] = True
        receipt = {
            "context": context, "detectedAt": window["end"], "polling": {"decision": "complete"},
            "signals": {s: {"status": "received", "lastReceivedAt": start + 50} if s in missing
                        else {"status": "unsupported"} for s in signals},
        }
        facts = {"runtime": runtime, "guide": guide, "received-receipt": receipt}
        screens = ["guide", "parameters", "destination", "mobile", "mobile-check", "help", "received-receipt"]
        if credential == "confirmed":
            screens.append("confirm")
        trace = {PROJECT: "1", SWITCH: "3", RESTART: "2"}[tag] * 32
        if name in ("ruby", "rust", "swift", "elixir"):
            runtime["traceId"] = trace
        for signal, record in records(trace, start + 50, service["name"]).items():
            if signal not in missing:
                continue
            common = {"service": service, "range": window, "sample": record["sample"]}
            query = {**SCOPE, "serviceName": service["name"], **window, "signal": signal, "intakeProfileId": profile}
            table, api = "hertzbeat_otlp_" + signal, "/api/" + signal + "/list"
            if signal == "metrics":
                query["query"] = "hertzbeat_operation_calls_total"
                table, api = '"hertzbeat_operation_calls_total"', "/api/ingestion/otlp/metrics/console"
            prefix = "received-" + signal
            facts[prefix + "-sql"] = {
                **common, **record, "sql": f"SELECT * FROM {table} WHERE service_name='{service['name']}'",
                "empty": False, "latest": start + 50,
            }
            request = {**query, "temporalAggregation": "rollup_samples:raw"} if signal == "metrics" else query
            facts[prefix + "-explore"] = {
                **common, "status": 200, "sha256": "e" * 64,
                "href": "/explore?" + urlencode(query), "query": api + "?" + urlencode(request),
            }
            screens.append(prefix)
        for key, data in facts.items():
            save(self.root / "facts" / f"{tag}-{key}.json", data)
        for view in screens:
            (self.root / "screens" / f"{tag}-{view}.png").write_bytes(b"unit")

    def validate(self, case="ruby", arch="arm64"):
        project.validate(
            self.root, case, TAG, arch, proof.CASES[case],
            guide_reader=proof.validate_guide, readback=proof.validate_readback, check_versions=proof.check_versions,
        )

    def test_scoped_pairs_and_trace_only_elixir(self):
        pairs = [(case, "arm64") for case in project.CASES] + [("go-http", "amd64"), ("go-grpc", "amd64")]
        for case, arch in pairs:
            with self.subTest(case=case, arch=arch), tempfile.TemporaryDirectory() as folder:
                self.root = Path(folder)
                (self.root / "screens").mkdir()
                self.emit(case, PROJECT, arch)
                self.emit(case, RESTART, arch)
                if case == "swift-external":
                    self.emit("swift", SWITCH, arch)
                self.validate(case, arch)

    def test_program_trace_must_match_the_complete_sql_result_for_each_launch(self):
        for case in ("ruby", "rust", "swift", "elixir", "swift-external"):
            with self.subTest(case=case), tempfile.TemporaryDirectory() as folder:
                self.root = Path(folder)
                (self.root / "screens").mkdir()
                phases = [PROJECT, RESTART]
                if case == "swift-external":
                    phases.insert(1, SWITCH)
                for tag in phases:
                    self.emit("swift" if tag == SWITCH else case, tag)
                self.validate(case)
                for tag in phases:
                    # Keep the entire SQL, log, metric and Explore evidence self-consistent.
                    path = self.root / "facts" / f"{tag}-runtime.json"
                    original = json.loads(path.read_text())
                    for value in ("a" * 32, "0" * 32, "not-a-trace", None):
                        with self.subTest(tag=tag, invalid=value is None):
                            runtime = dict(original)
                            if value is None:
                                del runtime["traceId"]
                            else:
                                runtime["traceId"] = value
                            save(path, runtime)
                            with self.assertRaisesRegex(ValueError, "program trace"):
                                self.validate(case)
                    save(path, original)

    def test_swift_requires_the_same_program_on_both_profiles_before_the_anonymous_restart(self):
        self.emit("swift-external", PROJECT)
        self.emit("swift-external", RESTART)
        with self.assertRaisesRegex(ValueError, "Incomplete SDK project"):
            self.validate("swift-external")
        self.emit("swift", SWITCH)
        self.validate("swift-external")
        path = self.root / "facts" / f"{SWITCH}-runtime.json"
        original = json.loads(path.read_text())
        for change in ({"program": "a" * 64}, {"anonymous": True}, {"switchProfile": False}, {"preparedAt": 1000}):
            with self.subTest(field=next(iter(change))):
                save(path, {**original, **change})
                with self.assertRaises(ValueError):
                    self.validate("swift-external")
        save(path, original)
        for path in (self.root / "facts").glob(RESTART + "-received-*.json"):
            path.write_text(path.read_text().replace("2" * 32, "3" * 32))
        path = self.root / "facts" / f"{RESTART}-runtime.json"
        save(path, {**json.loads(path.read_text()), "traceId": "3" * 32})
        with self.assertRaisesRegex(ValueError, "reused"):
            self.validate("swift-external")

    def test_runtime_launcher_and_evidence_are_bound_to_each_round(self):
        self.emit("ruby", PROJECT)
        self.emit("ruby", RESTART)
        self.validate()
        for kind, path, bad in (
            ("runtime", "original", "a" * 64), ("runtime", "program", "1" * 64),
            ("runtime", "originalLauncher", "a" * 64), ("runtime", "launcher", "d" * 64),
            ("runtime", "commands.configure_exporter", "e" * 64), ("runtime", "cleanRestart", False),
            ("runtime", "launchedAt", 1999), ("runtime", "preparedAt", 1020),
            ("runtime", "versions.sdk", "1.0.0"), ("runtime", "protocol", "grpc"),
            ("runtime", "arch", "amd64"), ("runtime", "entry", "ruby checkout.rb"),
            ("guide", "steps.credential", "confirmed"), ("guide", "service.namespace", "different"),
            ("guide", "setup.launch.target", "checkout.sh"), ("guide", "signals.logs", "unsupported"),
            ("received-receipt", "signals.metrics.status", "waiting"),
            ("received-logs-explore", "query", "/api/logs/list"),
            ("received-metrics-sql", "latest", 2051),
        ):
            with self.subTest(kind=kind, field=path):
                target = self.root / "facts" / f"{RESTART}-{kind}.json"
                original = target.read_bytes()
                data = json.loads(original)
                obj = data
                *keys, key = path.split(".")
                for item in keys:
                    obj = obj[item]
                obj[key] = bad
                save(target, data)
                with self.assertRaises(ValueError):
                    self.validate()
                target.write_bytes(original)
        (self.root / "facts" / f"{PROJECT}-received-metrics-explore.json").unlink()
        with self.assertRaisesRegex(ValueError, "Incomplete SDK project"):
            self.validate()

    def test_wrong_operation_log_counter_and_span_are_rejected(self):
        runtime = {"framework": "ruby", "launchedAt": 20, "traceId": "1" * 32}
        for signal, key, bad in (
            ("logs", "body", "Started checkout"), ("logs", "trace_id", "3" * 32),
            ("logs", "span_id", "3" * 16), ("logs", "timestamp", 19_000_000),
            ("traces", "span_name", "checkout"), ("traces", "span_id", "0" * 16),
            ("traces", "timestamp", 19_000_000), ("metrics", "greptime_value", 2),
            ("metrics", "greptime_value", True), ("metrics", "greptime_timestamp", 19),
        ):
            with self.subTest(signal=signal, field=key):
                batch = records("1" * 32, 50)
                batch[signal]["rows"][0][key] = bad
                with self.assertRaises(ValueError):
                    project.check_reservation(batch, runtime)
        batch = records("1" * 32, 50)
        batch["logs"]["rows"] *= 2
        with self.assertRaises(ValueError):
            project.check_reservation(batch, runtime)
        batch = records("1" * 32, 50)
        batch["metrics"]["sample"]["metric"] = "hertzbeat_operation_calls"
        with self.assertRaisesRegex(ValueError, "counter"):
            project.check_reservation(batch, runtime)

    def test_replayed_trace_with_new_timestamp_is_not_a_restart(self):
        self.emit("ruby", PROJECT)
        self.emit("ruby", RESTART)
        for path in (self.root / "facts").glob(RESTART + "-received-*.json"):
            path.write_text(path.read_text().replace("2" * 32, "1" * 32))
        path = self.root / "facts" / f"{RESTART}-runtime.json"
        save(path, {**json.loads(path.read_text()), "traceId": "1" * 32})
        with self.assertRaisesRegex(ValueError, "reused"):
            self.validate()

    def test_native_project_and_relay_cannot_substitute_for_a_different_route(self):
        for case, change in (
            ("go-grpc", {"protocol": "http/protobuf"}),
            ("go-http", {"versions": {"runtime": f"go version go{proof.GO} linux/arm64", "modules": []}}),
            ("cpp", {"versions": {"runtime": "g++ 13", "sdk": "1.29.0"}}),
            ("swift-external", {"anonymous": False}),
        ):
            with self.subTest(case=case), tempfile.TemporaryDirectory() as folder:
                self.root = Path(folder)
                (self.root / "screens").mkdir()
                self.emit(case, PROJECT)
                self.emit(case, RESTART)
                if case == "swift-external":
                    self.emit("swift", SWITCH)
                path = self.root / "facts" / f"{PROJECT}-runtime.json"
                save(path, {**json.loads(path.read_text()), **change})
                with self.assertRaises(ValueError):
                    self.validate(case)

    def test_matching_copied_and_executed_changes_still_need_approved_pins(self):
        self.emit("cpp", PROJECT)
        self.emit("cpp", RESTART)
        for suffix, key in (("runtime", "commands"), ("guide", "hashes")):
            path = self.root / "facts" / f"{PROJECT}-{suffix}.json"
            changed = json.loads(path.read_text())
            changed[key]["cpp_build"] = "1" * 64
            save(path, changed)
        with self.assertRaisesRegex(ValueError, "Unreviewed"):
            self.validate("cpp")
