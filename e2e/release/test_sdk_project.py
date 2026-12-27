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

"""The real language builds and OTLP checks run in the native sender jobs."""

import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import project_native
import sdk_project
from versions import sha
from workload import CLEAR_OVERRIDES, GUIDES, digest

TAG = "hb-inventory-123"
TOKEN = "only-a-test-value"


def request(name, anonymous=False):
    endpoint = "http://127.0.0.1:4318" if anonymous else "http://127.0.0.1:19480/api/otlp"
    headers = "" if anonymous else "Authorization=Bearer" + (" " if name == "elixir" else "%20") + TOKEN
    lines = [
        *CLEAR_OVERRIDES.splitlines(),
        f"export OTEL_EXPORTER_OTLP_ENDPOINT='{endpoint}'",
        "export OTEL_EXPORTER_OTLP_PROTOCOL='http/protobuf'",
    ]
    if anonymous:
        lines.insert(0, "unset OTEL_EXPORTER_OTLP_HEADERS")
    if headers:
        lines.append(f"export OTEL_EXPORTER_OTLP_HEADERS='{headers}'")
    lines += [
        "export OTEL_SERVICE_NAME=" + TAG,
        "export OTEL_RESOURCE_ATTRIBUTES='service.namespace=store,"
        "deployment.environment.name=test,service.instance.id=i1'",
    ]
    # Deliberately inert strings for the merge contract. The production allowlist rejects them.
    blocks = {
        "sdk_setup": "DEPENDENCIES\n",
        "sdk_example": "MODULE\n",
        "sdk_call": "OPERATION\n",
        "configure_exporter": "\n".join(lines),
    }
    if name in ("swift", "elixir"):
        blocks["sdk_target"] = "TARGET\n"
    return {
        "project": True,
        "framework": name,
        "anonymous": anonymous,
        "blocks": blocks,
        "service": {"name": TAG, "namespace": "store", "environment": "test", "serviceInstanceId": "i1"},
        "token": "" if anonymous else TOKEN,
    }


def pins(data):
    return {key: digest(value) for key, value in data["blocks"].items() if key.startswith("sdk_")}


class NativeProjectTest(unittest.TestCase):
    # Inert fragments exercise the writer. The release runner only accepts the pinned Java-rendered blocks.
    PARTS = {
        "go": {
            "install_install_command": "go get go.opentelemetry.io/otel@v1.48.0 "
                "go.opentelemetry.io/otel/sdk@v1.48.0 go.opentelemetry.io/otel/sdk/metric@v1.48.0 "
                "go.opentelemetry.io/otel/sdk/log@v1.48.0 go.opentelemetry.io/contrib/exporters/autoexport@v0.73.0",
            "start_sdk_initialization": "package main\n// unit test\n",
            "start_application_startup": "defer startTelemetry()()",
            "go_operation": "defer observeOperation()()",
        },
        "cpp": {
            "cpp_install": "INSTALL",
            "cpp_link": "LINK\n# target_link_libraries(stock PRIVATE inventory-api_hertzbeat_otel)\n",
            "cpp_header": "#pragma once\n",
            "cpp_include": '#include "hertzbeat_otel.hpp"',
            "cpp_operation": "hertzbeat_otel::Operation hb_operation{__func__};",
            "cpp_build": 'cmake -S . -B build-hertzbeat -G Ninja -DCMAKE_PREFIX_PATH="$HOME/.local/'
                'opentelemetry-cpp-1.30.0" && cmake --build build-hertzbeat --target inventory-api',
        },
    }

    def test_native_pins_and_installer_match_the_project_build(self):
        self.assertEqual(set(project_native.PINS), self.PARTS.keys())
        self.assertEqual(project_native.PINS["cpp"]["cpp_install"], sha(GUIDES / "install-cpp.sh"))
        inert = {"cpp_install", "cpp_link", "cpp_header", "start_sdk_initialization"}
        for name, blocks in self.PARTS.items():
            expected = project_native.PINS[name]
            self.assertEqual(set(expected), blocks.keys())
            for key, value in expected.items():
                self.assertRegex(value, "^[0-9a-f]{64}$")
                if key not in inert:
                    self.assertEqual(value, digest(blocks[key]), key)

    def test_native_integration_preserves_existing_code_and_build_targets(self):
        for name, parts in self.PARTS.items():
            with self.subTest(name=name), tempfile.TemporaryDirectory() as tmp:
                case = Path(tmp) / TAG
                original = project_native.ORIGINAL[name]
                self.assertNotRegex(original.read_text().lower(), r"otel_|opentelemetry|hertzbeat_|trace-id")
                blocks = {**parts, "configure_exporter": request(name)["blocks"]["configure_exporter"]}
                hashes = {k: digest(v) for k, v in parts.items()}
                with patch.dict(project_native.PINS, {name: hashes}):
                    self.assertEqual(project_native.write_project(name, case, blocks), hashes)
                text = (case / original.name).read_text()
                if name == "cpp":
                    self.assertEqual((case / "hertzbeat_otel.hpp").read_text(), parts["cpp_header"])
                    cmake = original.with_name("CMakeLists.txt").read_text()
                    self.assertIn("add_library(stock STATIC src/stock.cc)", cmake)
                    self.assertIn("target_link_libraries(inventory-api PRIVATE stock)", cmake)
                    self.assertEqual((case / "CMakeLists.txt").read_text(), cmake + parts["cpp_link"].replace("# ", ""))
                    self.assertEqual(text, original.read_text())
                    original = original.parent / "src/stock.cc"
                    text = (case / "src/stock.cc").read_text()
                    self.assertNotIn("main(", text)
                    restored = text.replace(parts["cpp_include"] + "\n", "")
                    restored = restored.replace("\n    " + parts["cpp_operation"], "")
                else:
                    self.assertEqual((case / "telemetry.go").read_text(), parts["start_sdk_initialization"])
                    self.assertEqual(sha(original.with_name("go.mod")), sha(case / "go.mod"))
                    restored = text.replace("\n\t" + parts["start_application_startup"], "")
                    restored = restored.replace("\n\t" + parts["go_operation"], "")
                self.assertEqual(restored, original.read_text())
                self.assertFalse(any(TOKEN in f.read_text() for f in case.rglob("*") if f.is_file()))

    def test_go_route_check_rejects_a_different_clipboard_and_a_missing_test(self):
        with tempfile.TemporaryDirectory() as tmp, patch("project_native.run", return_value="ok") as run:
            case = Path(tmp) / (TAG + "-project")
            case.mkdir()
            sample = Path(tmp) / TAG / "cmd/application/order.go"
            sample.parent.mkdir(parents=True)
            sample.write_text("package main")
            with self.assertRaisesRegex(ValueError, "Different Go sample"):
                project_native.check_go_sample(case, {})
            run.assert_not_called()
            sample.write_bytes((GUIDES / "order.go").read_bytes())
            with self.assertRaisesRegex(ValueError, "not exercised"):
                project_native.check_go_sample(case, {})
            self.assertFalse(list(case.iterdir()))

    def test_cpp_never_supplies_a_missing_business_library_instruction(self):
        parts = dict(self.PARTS["cpp"], cpp_link="LINK\n")
        hashes = {k: digest(v) for k, v in parts.items()}
        with tempfile.TemporaryDirectory() as tmp, patch.dict(project_native.PINS, {"cpp": hashes}):
            with self.assertRaisesRegex(ValueError, "merge point"):
                project_native.write_project("cpp", Path(tmp) / TAG, parts)

    def test_native_writer_rejects_unknown_missing_or_altered_code_before_writing(self):
        for name, parts in self.PARTS.items():
            with self.subTest(name=name), tempfile.TemporaryDirectory() as tmp:
                case = Path(tmp) / TAG
                with self.assertRaisesRegex(ValueError, "native SDK"):
                    project_native.write_project(name, case, parts)
                hashes = {k: digest(v) for k, v in parts.items()}
                with patch.dict(project_native.PINS, {name: hashes}):
                    changed = [dict(parts, sdk_run="unexpected")]
                    for key in parts:
                        changed.append({k: v for k, v in parts.items() if k != key})
                        changed.append({**parts, key: parts[key] + "unreviewed"})
                    for blocks in changed:
                        with self.assertRaisesRegex(ValueError, "native SDK"):
                            project_native.write_project(name, case, blocks)
                        self.assertFalse(case.exists())


class SdkProjectTest(unittest.TestCase):
    def test_inventory_fixtures_are_uninstrumented_and_retain_their_business_operation(self):
        for name, original in sdk_project.ORIGINAL.items():
            with self.subTest(name=name), tempfile.TemporaryDirectory() as tmp:
                case = Path(tmp) / TAG
                root = sdk_project.PROJECTS / name
                for src in root.rglob("*"):
                    if src.is_file():
                        self.assertNotRegex(src.read_text().lower(), r"otel_|telemetry|trace-id|hertzbeat_")
                data = request(name)
                with patch.dict(sdk_project.PINS, {name: pins(data)}):
                    sdk_project.write_project(name, case, data["blocks"], False)
                business = (case / original.relative_to(root)).read_text()
                self.assertIn("reserved 1, remaining ", business)
                self.assertNotIn("MODULE", business)
                text = "\n".join(p.read_text() for p in case.rglob("*") if p.is_file())
                for key in ("DEPENDENCIES", "MODULE", "OPERATION", "TARGET"):
                    expected = key != "TARGET" or name in {"swift", "elixir"}
                    self.assertEqual(text.count(key), int(expected))
                self.assertNotIn(TOKEN, text)
                self.assertNotIn("OTEL_", text)

    def test_unreviewed_or_missing_fragments_never_reach_the_filesystem_or_compiler(self):
        profiles = [(name, False) for name in sdk_project.ORIGINAL] + [("swift", True)]
        for name, anonymous in profiles:
            approved = sdk_project.PINS[name]
            with self.subTest(name=name, anonymous=anonymous), tempfile.TemporaryDirectory() as tmp:
                case = Path(tmp) / TAG
                data = request(name, anonymous)
                self.assertEqual(set(approved), set(pins(data)))
                for value in approved.values():
                    self.assertRegex(value, "^[0-9a-f]{64}$")
                with self.assertRaises(ValueError):
                    sdk_project.run_project(data, case, Path(tmp))
                current = data["blocks"]
                with patch.dict(sdk_project.PINS, {name: pins(data)}):
                    changed = [dict(current, sdk_run="unexpected"), dict(current, sdk_build="unexpected")]
                    for block in current:
                        changed.append({k: v for k, v in current.items() if k != block})
                        changed.append({**current, block: current[block] + "unexpected"})
                    for blocks in changed:
                        with self.assertRaises(ValueError):
                            sdk_project.run_project(dict(data, blocks=blocks), case, Path(tmp))
                self.assertFalse(case.exists())

    def test_swift_uses_one_reviewed_project_and_no_server_credential_for_the_relay(self):
        self.assertEqual(set(sdk_project.PINS), set(sdk_project.ORIGINAL))
        with tempfile.TemporaryDirectory() as tmp:
            case = Path(tmp) / TAG
            external = request("swift", True)
            with patch.dict(sdk_project.PINS, {"swift": pins(external)}):
                for anonymous in (False, True):
                    data = request("swift", anonymous)
                    folder = Path(tmp) / str(anonymous)
                    sdk_project.write_project("swift", folder, data["blocks"], anonymous)
                for f in (Path(tmp) / "False").rglob("*"):
                    if f.is_file():
                        self.assertEqual(sha(f), sha(Path(tmp) / "True" / f.relative_to(Path(tmp) / "False")))
                for invalid in (
                    request("ruby", True),
                    dict(external, token=TOKEN),
                    dict(external, blocks={**external["blocks"], "configure_exporter":
                        external["blocks"]["configure_exporter"].split("\n", 1)[1]}),
                    dict(external, anonymous=False),
                    dict(external, project=False),
                ):
                    with self.assertRaises(ValueError):
                        sdk_project.run_project(invalid, case, Path(tmp))
            self.assertFalse(case.exists())

    def test_reservation_trace_comes_from_one_program_output_line(self):
        for name in ("ruby", "rust", "swift", "elixir"):
            with self.subTest(name=name):
                line = "trace-id " + "A7" * 16
                result = "build diagnostic\n" + line + "\n" + sdk_project.OUTPUT + "\n"
                self.assertEqual(sdk_project.check_output(name, result), "a7" * 16)
                for invalid in ("", line + "\n" + line, line + "\ntrace-id malformed", line + "0",
                                "trace-id " + "0" * 32, "trace-id " + "g" * 32):
                    with self.assertRaisesRegex(ValueError, "trace"):
                        sdk_project.check_output(name, invalid + "\n" + sdk_project.OUTPUT)
                with self.assertRaisesRegex(ValueError, "reservation"):
                    sdk_project.check_output(name, result + sdk_project.OUTPUT)
        for name in ("go", "cpp"):
            self.assertIsNone(sdk_project.check_output(name, sdk_project.OUTPUT + "\n"))

    def test_swift_switches_exporters_on_one_unchanged_build(self):
        relay, direct = request("swift", True), request("swift")
        for data, suffix in ((relay, "-project"), (direct, "-project-direct")):
            data["service"]["name"] += suffix
            blocks = data["blocks"]
            blocks["configure_exporter"] = blocks["configure_exporter"].replace(TAG, TAG + suffix)
        direct["switchProfile"] = True

        def build(name, case, tools, blocks):
            binary = case / sdk_project.PROGRAM[name]
            binary.parent.mkdir(parents=True)
            binary.write_bytes(b"inventory")
            (case / "Package.resolved").write_text("locked")
            return {}, "Swift version 6.4.3"

        with (
            tempfile.TemporaryDirectory() as tmp,
            patch.dict(sdk_project.PINS, {"swift": pins(relay)}),
            patch("sdk_project.prepare", side_effect=build) as compiler,
            patch("workload.run", side_effect=["trace-id " + c * 32 + "\nreserved 1, remaining 2\n"
                                              for c in ("a", "b")]) as command,
            patch("sys.stderr", io.StringIO()), patch("sys.stdin", io.StringIO("send\nsend\n")),
        ):
            original = Path(tmp) / relay["service"]["name"]
            switch = Path(tmp) / direct["service"]["name"]
            first = sdk_project.run_project(relay, original, Path(tmp))
            saved = original / "inventory-state.json"
            before = saved.read_bytes()
            second = sdk_project.run_project(direct, switch, Path(tmp))
            compiler.assert_called_once()
            self.assertEqual(command.call_count, 2)
            self.assertEqual(command.call_args.args[1], original)
            expected = direct["blocks"]["configure_exporter"] + "\n" + first["entry"]
            self.assertEqual(command.call_args.kwargs["script"], expected)
            self.assertEqual(first["traceId"], "a" * 32)
            self.assertEqual(second["traceId"], "b" * 32)
            self.assertNotIn("traceId", json.loads(before))
            self.assertTrue(second["switchProfile"])
            self.assertFalse(second["anonymous"])
            self.assertEqual(first["program"], second["program"])
            self.assertEqual(saved.read_bytes(), before)
            self.assertNotIn(TOKEN, json.dumps(second))
            self.assertFalse(switch.exists())
            for data in (dict(direct, token=""), dict(direct, grpc=True),
                         dict(direct, blocks=dict(direct["blocks"], sdk_example="changed"))):
                with self.assertRaises(ValueError):
                    sdk_project.run_project(data, switch, Path(tmp))
            (original / sdk_project.PROGRAM["swift"]).write_bytes(b"different")
            with self.assertRaisesRegex(ValueError, "Different inventory"):
                sdk_project.run_project(direct, switch, Path(tmp))
            self.assertEqual(command.call_count, 2)

    def test_waits_for_browser_and_hashes_only_the_copied_fragments_and_masked_exporter(self):
        data = request("rust")
        hashes = pins(data)
        expected = data["blocks"]["configure_exporter"]

        def build(name, case, tools, blocks):
            file = case / sdk_project.PROGRAM[name]
            file.parent.mkdir(parents=True)
            file.write_bytes(b"unit-test-build")
            return {}, "rustc 1.100.1"

        with (
            tempfile.TemporaryDirectory() as tmp,
            patch.dict(sdk_project.PINS, {"rust": hashes}),
            patch("sdk_project.prepare", side_effect=build),
            patch("workload.run") as command,
            patch("sys.stderr", io.StringIO()),
        ):
            case = Path(tmp) / TAG
            with patch("sys.stdin", io.StringIO("")), self.assertRaisesRegex(ValueError, "Missing browser"):
                sdk_project.run_project(data, case, Path(tmp))
            command.assert_not_called()
            command.return_value = "trace-id " + "a" * 32 + "\nreserved 1, remaining 2\n"
            (Path(tmp) / "retry").mkdir()
            with patch("sys.stdin", io.StringIO("send\n")):
                result = sdk_project.run_project(data, Path(tmp) / "retry" / TAG, Path(tmp))
            self.assertEqual(command.call_args.kwargs["script"], expected + "\n" + result["entry"])
            hashes = dict(hashes, configure_exporter=digest(expected.replace(TOKEN, "${HERTZBEAT_TOKEN}")))
            self.assertEqual(result["traceId"], "a" * 32)
            self.assertEqual(result["commands"], hashes)
            self.assertNotIn(TOKEN, json.dumps(result))
            self.assertEqual(result["original"], sha(sdk_project.ORIGINAL["rust"]))
            self.assertLessEqual(result["preparedAt"], result["launchedAt"])
            self.assertEqual(result["program"], digest("unit-test-build"))
            self.assertEqual(result["launcher"], digest(sdk_project.original_script(result["entry"])))
            self.assertNotIn(TOKEN, (Path(tmp) / "retry" / TAG / "inventory-state.json").read_text())

    def test_restart_rejects_a_different_scope_program_launcher_or_extra_configuration(self):
        data = request("rust")
        exporter = data["blocks"]["configure_exporter"]
        suffix = digest(exporter.replace(TOKEN, "${HERTZBEAT_TOKEN}"))[:16]
        blocks = {
            "configure_private_file": "",
            "configure_exporter": exporter,
            "configure_launcher": f'otel_dir="$HOME/.config/hertzbeat/{TAG}/{suffix}"\n. "$otel_dir/otel.env"',
            "send_launch": "./bin/run-orders.sh",
        }
        data.update(restart=True, blocks=blocks)
        result = {
            "framework": "rust", "tag": TAG, "arch": "arm64", "protocol": "http/protobuf", "anonymous": False,
            "versions": {}, "entry": sdk_project.ENTRY["rust"], "original": sha(sdk_project.ORIGINAL["rust"]),
            "commands": {"configure_exporter": digest(exporter.replace(TOKEN, "${HERTZBEAT_TOKEN}"))},
        }
        with tempfile.TemporaryDirectory() as tmp:
            case = Path(tmp) / TAG
            binary = case / sdk_project.PROGRAM["rust"]
            binary.parent.mkdir(parents=True)
            binary.write_bytes(b"inventory")
            with self.assertRaisesRegex(ValueError, "Unexpected exporter"):
                sdk_project.save_project(case, "rust", result, {"OTEL_SERVICE_NAME": TAG})
            result["traceId"] = "a" * 32
            sdk_project.save_project(case, "rust", result, {})
            with patch("sdk_project.replay_script", return_value=("trace-id " + "b" * 32 + "\n" + sdk_project.OUTPUT, {})):
                restarted = sdk_project.restart_project(data, case, Path(tmp))
            self.assertEqual(restarted["traceId"], "b" * 32)
            with patch("sdk_project.replay_script", return_value=(sdk_project.OUTPUT, {})):
                with self.assertRaisesRegex(ValueError, "trace"):
                    sdk_project.restart_project(data, case, Path(tmp))
            with self.assertRaisesRegex(ValueError, "instructions"):
                bad = dict(data, blocks=dict(blocks, sdk_run="extra"))
                sdk_project.restart_project(bad, case, Path(tmp))
            with self.assertRaisesRegex(ValueError, "Exporter changed"):
                bad = dict(data, service=dict(data["service"], namespace="other"),
                           blocks=dict(blocks, configure_exporter=exporter.replace("store", "other")))
                sdk_project.restart_project(bad, case, Path(tmp))
            binary.write_bytes(b"changed")
            with self.assertRaisesRegex(ValueError, "Different inventory"):
                sdk_project.restart_project(data, case, Path(tmp))
            binary.write_bytes(b"inventory")
            (case / "bin/run-orders.sh").write_text("#!/bin/sh\nexec true\n")
            with self.assertRaisesRegex(ValueError, "launcher"):
                sdk_project.restart_project(data, case, Path(tmp))
