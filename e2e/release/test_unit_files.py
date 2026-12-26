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

"""Native offline parser tests. These cannot stand in for a running application or telemetry receipt."""

import platform
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import unit_files
from workload import digest

ARCH = {"x86_64": "amd64", "aarch64": "arm64"}.get(platform.machine())
UNIT = "orders.service"
PATH = "/etc/hertzbeat/orders.service/otel.env"


def request():
    return {
        "recipe": "ruby_sdk",
        "service": {"name": "hb-orders", "namespace": "shop", "environment": "canary", "serviceInstanceId": "node-1"},
        "launch": {"mode": "systemd", "target": UNIT},
        "blocks": {
            "configure_service_file": (
                "sudo install -d -m 755 /etc/hertzbeat/orders.service /etc/systemd/system/orders.service.d\n"
                f"sudo touch {PATH}\nsudo chmod 600 {PATH}\nsudoedit {PATH}"
            ),
            "configure_launcher": "[Service]\nEnvironmentFile=" + PATH + "".join(
                f"\nUnsetEnvironment=OTEL_EXPORTER_OTLP_{signal}_ENDPOINT "
                f"OTEL_EXPORTER_OTLP_{signal}_PROTOCOL OTEL_EXPORTER_OTLP_{signal}_HEADERS"
                for signal in ("TRACES", "METRICS", "LOGS")
            ),
            "configure_dropin": "sudoedit /etc/systemd/system/orders.service.d/90-hertzbeat.conf",
            "send_launch": (
                "sudo systemctl daemon-reload && sudo systemctl restart orders.service "
                "&& systemctl is-active orders.service"
            ),
            "configure_exporter": (
                "OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:19480/api/otlp\n"
                "OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf\n"
                "OTEL_EXPORTER_OTLP_HEADERS=Authorization=Bearer%20${HERTZBEAT_TOKEN}\n"
                "OTEL_SERVICE_NAME=hb-orders\n"
                "OTEL_RESOURCE_ATTRIBUTES=service.namespace=shop,deployment.environment.name=canary,"
                "service.instance.id=node-1"
            ),
        },
    }


class OfflineUnitTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)

    def test_swift_anonymous_drop_in_clears_inherited_headers_only_for_that_profile(self):
        direct = request()
        direct["recipe"] = "swift_sdk"
        direct["intakeProfileId"] = "server-direct"
        self.assertEqual(unit_files.verify(direct, ARCH, self.root)["status"], "verified")
        clear = "\nUnsetEnvironment=OTEL_EXPORTER_OTLP_HEADERS"
        anonymous = dict(direct, intakeProfileId="external-none", blocks=direct["blocks"].copy())
        blocks = anonymous["blocks"]
        blocks["configure_exporter"] = "\n".join(
            line.replace("19480/api/otlp", "4318") for line in blocks["configure_exporter"].splitlines()
            if not line.startswith("OTEL_EXPORTER_OTLP_HEADERS=")
        )
        with self.assertRaises(ValueError):
            unit_files.verify(anonymous, ARCH, self.root)
        blocks["configure_launcher"] += clear
        receipt = unit_files.verify(anonymous, ARCH, self.root)
        self.assertEqual(receipt["status"], "verified", receipt.get("reason"))
        self.assertFalse(receipt["started"])
        self.assertEqual(receipt["hashes"]["configure_launcher"], digest(blocks["configure_launcher"]))
        row = {"mode": "systemd", "recipe": "swift_sdk", "launch": anonymous["launch"], "hashes": receipt["hashes"]}
        unit_files.check_proof(row, receipt, ARCH, "external-none")
        with self.assertRaises(ValueError):
            unit_files.check_proof(row, receipt, ARCH)
        with tempfile.TemporaryDirectory(dir=self.root) as empty, self.assertRaisesRegex(ValueError, "did not load"):
            unit_files.parse(Path(empty), UNIT, PATH, direct["blocks"], "external-none")
        for invalid in (
            dict(anonymous, recipe="ruby_sdk"),
            dict(anonymous, intakeProfileId="server-direct"),
            dict(anonymous, blocks=dict(blocks, configure_exporter=direct["blocks"]["configure_exporter"])),
            dict(direct, blocks=dict(direct["blocks"], configure_launcher=blocks["configure_launcher"])),
        ):
            with self.assertRaises(ValueError):
                unit_files.verify(invalid, ARCH, self.root)
        self.assertEqual(list(self.root.iterdir()), [])

    def test_native_parser_accepts_the_copied_unit_without_starting_it(self):
        data = request()
        incomplete = request()
        incomplete["blocks"]["configure_launcher"] = data["blocks"]["configure_launcher"].replace(
            " OTEL_EXPORTER_OTLP_METRICS_HEADERS", ""
        )
        with self.assertRaises(ValueError):
            unit_files.verify(incomplete, ARCH, self.root)
        receipt = unit_files.verify(data, ARCH, self.root)
        self.assertEqual(receipt["status"], "verified", receipt.get("reason"))
        self.assertEqual(list(self.root.iterdir()), [])
        self.assertFalse(receipt["started"])
        row = {
            "mode": "systemd", "recipe": data["recipe"], "launch": data["launch"],
            "hashes": {k: digest(v) for k, v in data["blocks"].items()},
        }
        unit_files.check_proof(row, receipt, ARCH)
        for change in (
            {"started": True}, {"arch": "other"}, {"unit": "other.service"}, {"version": ""},
            {"executable": "unknown"}, {"status": "unavailable"}, {"hashes": {}},
            {"hashes": dict(receipt["hashes"], configure_exporter="0" * 64)},
        ):
            with self.subTest(change=change), self.assertRaises(ValueError):
                unit_files.check_proof(row, {**receipt, **change}, ARCH)

    def test_an_ignored_drop_in_is_not_a_successful_parse(self):
        blocks = request()["blocks"]
        # The tool may exit zero even after silently ignoring a relative EnvironmentFile.
        blocks["configure_launcher"] = "[Service]\nEnvironmentFile=relative"
        with self.assertRaisesRegex(ValueError, "did not load"):
            unit_files.parse(self.root, UNIT, PATH, blocks)

    def test_missing_and_non_native_tools_are_reported(self):
        missing = self.root / "absent-systemd-analyze"
        with patch.object(unit_files, "ANALYZE", missing):
            receipt = unit_files.verify(request(), ARCH, self.root)
            self.assertEqual(receipt["status"], "unavailable")
            self.assertIn("missing", receipt["reason"])
        other = "amd64" if ARCH == "arm64" else "arm64"
        receipt = unit_files.verify(request(), other, self.root)
        self.assertEqual(receipt["status"], "unavailable")
        self.assertIn("native", receipt["reason"])
        self.assertEqual(list(self.root.iterdir()), [])

    def test_inconsistent_or_unredacted_service_files_are_rejected_before_writing(self):
        for key, old, bad in (
            ("configure_exporter", "${HERTZBEAT_TOKEN}", "synthetic-secret"),
            ("configure_exporter", "shop", "wrong-scope"),
            ("configure_exporter", "http/protobuf", "grpc"),
            ("configure_service_file", "600", "644"),
            ("configure_launcher", "/etc/", "/tmp/"),
            ("configure_dropin", "orders.service", "wrong.service"),
            ("send_launch", "restart", "stop"),
        ):
            with self.subTest(key=key):
                data = request()
                data["blocks"][key] = data["blocks"][key].replace(old, bad)
                with self.assertRaises(ValueError):
                    unit_files.verify(data, ARCH, self.root)
        data = request()
        data["launch"]["target"] = "../orders.service"
        with self.assertRaisesRegex(ValueError, "Invalid unit"):
            unit_files.verify(data, ARCH, self.root)
        self.assertEqual(list(self.root.iterdir()), [])
