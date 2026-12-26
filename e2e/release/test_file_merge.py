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

"""Negative controls for file merge. Only the browser release job can certify a real collector."""

import subprocess
import tempfile
import unittest
from copy import deepcopy
from pathlib import Path

import file_merge


TAG = "hb-12345678-001"
MORE = TAG + "-more"
FILE_ENV = f"""export HERTZBEAT_OTEL_RUNTIME_ENABLED=true
export HERTZBEAT_OTEL_HOST_METRICS_ENABLED=false
export HERTZBEAT_OTLP_HTTP_ENDPOINT='http://127.0.0.1:19000/api/otlp'
export HERTZBEAT_OTLP_TOKEN=fixture
export OTEL_RESOURCE_ATTRIBUTES=service.name={TAG},service.namespace=orders,deployment.environment.name=dev,service.instance.id=node"""


def source(merging):
    service = MORE if merging else TAG
    profile = "billing" if merging else "orders"
    path = "active.log" if merging else "*.log"
    host = "" if merging else "\n    host-metrics-enabled: ${HERTZBEAT_OTEL_HOST_METRICS_ENABLED}"
    return f"""collector:
  otel-runtime:
    enabled: ${{HERTZBEAT_OTEL_RUNTIME_ENABLED}}
    export-endpoint: ${{HERTZBEAT_OTLP_HTTP_ENDPOINT}}{host}
    token: ${{HERTZBEAT_OTLP_TOKEN}}
    file-log-allow-roots:
      - /var/log/{service}
    file-log-profiles:
      '{profile}':
        - /var/log/{service}/{path}
    file-log-sources:
      - name: "{service}"
        path-profile: '{profile}'"""


class MergeTest(unittest.TestCase):
    def test_directory_uses_the_canonical_scope_including_empty_fields_and_profile(self):
        service = {"name": "shop/orders", "namespace": "commerce", "environment": "prod",
                   "serviceInstanceId": "checkout-7d9", "endpoint": "/checkout/{id}"}
        directory = file_merge.merge_directory(service, file_merge.FILES, "server-primary")
        self.assertEqual(directory, "shop@orders/hertzbeat_file_logs/cdc73748cc22b34c")
        for key in ("namespace", "environment", "serviceInstanceId", "endpoint"):
            self.assertNotEqual(directory, file_merge.merge_directory({**service, key: ""}, file_merge.FILES, "server-primary"))
        self.assertNotEqual(directory, file_merge.merge_directory(service, file_merge.FILES, "server-direct"))
        for scope in ({}, {"namespace": "", "environment": "", "serviceInstanceId": None, "endpoint": ""}):
            self.assertEqual(file_merge.merge_directory({"name": MORE, **scope}, file_merge.FILES, "server-primary"),
                             f"{MORE}/{file_merge.FILES}/9075f57674ab1064")

    def test_token_rotation_only_rewrites_the_selected_instance(self):
        for recipe, key in ((file_merge.HYBRID, "HERTZBEAT_OTLP_TOKEN"), ("opentelemetry_collector", "HERTZBEAT_TOKEN")):
            with self.subTest(recipe=recipe), tempfile.TemporaryDirectory() as tmp:
                env = {"HOME": tmp, "PATH": "/usr/bin:/bin", "EDITOR": "tee"}
                service = {"name": MORE, "namespace": "orders", "environment": "prod"}
                for instance, value in (("one", "first"), ("two", "second"), ("one", "rotated")):
                    scope = {**service, "serviceInstanceId": instance}
                    directory = file_merge.merge_directory(scope, recipe, "server-direct")
                    subprocess.run(["bash", "-ec", file_merge.private_file(directory)], cwd=tmp, env=env,
                                   text=True, input=f"export {key}={value}", stdout=subprocess.DEVNULL, check=True, timeout=5)
                for instance, expected in (("one", "rotated"), ("two", "second")):
                    scope = {**service, "serviceInstanceId": instance}
                    directory = file_merge.merge_directory(scope, recipe, "server-direct")
                    load = file_merge.startup_line(directory, key)
                    result = subprocess.check_output(["bash", "-ec", load + f'\nprintf "%s" "${key}"'],
                                                     cwd=tmp, env=env, text=True, timeout=5)
                    self.assertEqual(result, expected)

    def test_omitted_scope_is_never_copied_from_the_previous_guide(self):
        request = {"name": MORE, "namespace": "", "environment": ""}
        for recipe in file_merge.EXTRA:
            with self.subTest(recipe=recipe), tempfile.TemporaryDirectory() as tmp:
                contents, _, _ = file_merge.environment(TAG, FILE_ENV, recipe, request)
                self.assertEqual(contents.splitlines()[0],
                                 'export OTEL_RESOURCE_ATTRIBUTES="${OTEL_RESOURCE_ATTRIBUTES:-service.name=' + MORE + '}"')
                (Path(tmp) / "saved").write_text(contents)
                load = file_merge.guarded_load("./saved")
                for key in ("service.namespace", "deployment.environment.name"):
                    env = {"OTEL_RESOURCE_ATTRIBUTES": f"service.name={TAG},{key}=canary,region=test"}
                    bad = subprocess.run(["bash", "-c", load + "\nprintf started"], cwd=tmp, env=env,
                                         text=True, capture_output=True, timeout=5)
                    self.assertEqual((bad.returncode, bad.stdout), (1, ""))
                    self.assertIn("FAIL: shared OTEL_RESOURCE_ATTRIBUTES " + key, bad.stderr)
                    self.assertIn("Edit", bad.stderr)
                    self.assertNotIn("canary", bad.stderr)

    def test_blank_fields_accept_absent_or_empty_attributes_alongside_an_exact_match(self):
        for scope, namespace in (("", ""), (",service.namespace=,deployment.environment.name=,service.instance.id=node", ""),
                                 (",service.namespace=wrong", "wrong")):
            with self.subTest(scope=scope), tempfile.TemporaryDirectory() as tmp:
                original = FILE_ENV.split(",service.namespace=", 1)[0] + scope
                form = {"name": MORE, "namespace": namespace, "environment": ""}
                contents, attrs, keys = file_merge.environment(TAG, original, file_merge.FILES, form)
                (Path(tmp) / "saved").write_text(contents)
                rejected = file_merge.verify_scope(tmp, {"PATH": "/usr/bin:/bin"}, file_merge.guarded_load("./saved"),
                                                   file_merge.FILES, TAG, attrs, keys)
                self.assertEqual(rejected, ["service.namespace", "deployment.environment.name"])

    def test_conflicting_form_field_is_checked_as_entered(self):
        request = {"name": MORE, "namespace": "orders", "environment": "prod", "serviceInstanceId": "node"}
        contents, _, _ = file_merge.environment(TAG, FILE_ENV, file_merge.FILES, request)
        with tempfile.TemporaryDirectory() as tmp:
            (Path(tmp) / "saved").write_text(contents)
            command = FILE_ENV + "\n" + file_merge.guarded_load("./saved") + "\nprintf started"
            result = subprocess.run(["bash", "-c", command], cwd=tmp, text=True, capture_output=True, timeout=5)
            self.assertEqual((result.returncode, result.stdout), (1, ""))
            self.assertIn("FAIL: shared OTEL_RESOURCE_ATTRIBUTES deployment.environment.name", result.stderr)

    def test_failed_scope_check_stops_plain_bash_launchers_and_keeps_interactive_shells_open(self):
        with tempfile.TemporaryDirectory() as tmp:
            (Path(tmp) / "saved").write_text("echo 'FAIL: wrong scope' >&2; return 1\n")
            command = file_merge.guarded_load("./saved") + "\nprintf continued"
            for interactive in (True, False):
                options = ["--noprofile", "--norc", "-ic"] if interactive else ["-c"]
                result = subprocess.run(["bash", *options, command], cwd=tmp, stdin=subprocess.DEVNULL,
                                        env={"HOME": tmp, "PATH": "/usr/bin:/bin"}, text=True,
                                        capture_output=True, timeout=5)
                self.assertIn("FAIL: wrong scope", result.stderr)
                self.assertEqual(result.returncode, 0 if interactive else 1)
                self.assertEqual(result.stdout, "continued" if interactive else "")

    def test_an_existing_host_keeps_its_name_interval_and_other_attributes(self):
        head = file_merge.sections(source(False))[0]
        old = head + "\n    host-metrics-interval: ${HERTZBEAT_OTEL_HOST_METRICS_INTERVAL}"
        common = head.replace("\n    host-metrics-enabled: ${HERTZBEAT_OTEL_HOST_METRICS_ENABLED}", "")
        previous = f"""export HERTZBEAT_OTEL_RUNTIME_ENABLED=true
export HERTZBEAT_OTEL_HOST_METRICS_ENABLED=true
export HERTZBEAT_OTLP_HTTP_ENDPOINT='http://127.0.0.1:19000/api/otlp'
export HERTZBEAT_OTLP_TOKEN=fixture
export OTEL_RESOURCE_ATTRIBUTES=service.name={TAG},service.namespace=orders,deployment.environment.name=dev,service.instance.id=node
export HERTZBEAT_OTEL_HOST_METRICS_INTERVAL=10s"""
        fragments = {
            file_merge.HYBRID: "\n    otlp-grpc-endpoint: ${HERTZBEAT_OTLP_GRPC_LISTEN_ENDPOINT}"
                               "\n    otlp-http-endpoint: ${HERTZBEAT_OTLP_HTTP_LISTEN_ENDPOINT}",
            file_merge.PROM: f'\n    prometheus-targets:\n      - name: "{MORE}"\n'
                             "        endpoint: 'http://127.0.0.1:19502/metrics'\n"
                             "        interval: 10s\n        timeout: 5s",
        }
        for recipe, addition in fragments.items():
            with self.subTest(recipe=recipe), tempfile.TemporaryDirectory() as tmp:
                updated = file_merge.combine(TAG, old, common + addition, recipe)
                self.assertEqual(updated, old + addition)
                requested = {"name": MORE, "namespace": "orders", "environment": "dev", "serviceInstanceId": "node"}
                contents, attributes, _ = file_merge.environment(TAG, previous, recipe, requested)
                self.assertNotIn("HERTZBEAT_OTEL_HOST_METRICS", contents)
                (Path(tmp) / "saved").write_text(contents)
                after = subprocess.check_output([
                    "bash", "-ec", previous + '\n. ./saved\nprintf "%s|%s|%s" "$HERTZBEAT_OTEL_HOST_METRICS_ENABLED"'
                    ' "$HERTZBEAT_OTEL_HOST_METRICS_INTERVAL" "$OTEL_RESOURCE_ATTRIBUTES"'
                ], cwd=tmp, text=True, timeout=5)
                self.assertEqual(after, "true|10s|" + attributes)
        with self.assertRaises(ValueError):
            file_merge.combine(TAG, old, old, file_merge.HOST)

    def test_add_receiver_without_replacing_the_original_stream(self):
        old = source(False)
        head = file_merge.sections(old)[0]
        common = head.replace("\n    host-metrics-enabled: ${HERTZBEAT_OTEL_HOST_METRICS_ENABLED}", "")
        cases = {
            file_merge.HOST: head + "\n    host-metrics-interval: ${HERTZBEAT_OTEL_HOST_METRICS_INTERVAL}",
            file_merge.HYBRID: common + "\n    otlp-grpc-endpoint: ${HERTZBEAT_OTLP_GRPC_LISTEN_ENDPOINT}"
                                       "\n    otlp-http-endpoint: ${HERTZBEAT_OTLP_HTTP_LISTEN_ENDPOINT}",
            file_merge.PROM: common + f'\n    prometheus-targets:\n      - name: "{MORE}"\n'
                                     "        endpoint: 'http://127.0.0.1:19502/metrics'\n"
                                     "        interval: 10s\n        timeout: 5s",
            "nginx": source(True).replace("'billing'", "nginx-access").replace("/" + MORE, "/nginx")
                                 .replace("active.log", "access.log"),
        }
        guide = {
            "recipe": file_merge.FILES, "service": {"name": TAG, "environment": "dev"},
            "platform": "linux_arm64", "intakeProfileId": "server-direct",
            "hashes": {"configure_source": file_merge.digest(old)},
        }
        for recipe, fragment in cases.items():
            with self.subTest(recipe=recipe):
                config = file_merge.combine(TAG, old, fragment, recipe)
                self.assertEqual(config.count("file-log-sources:"), 1)
                self.assertIn(f'- name: "{TAG}"', config)
                self.assertIn("/var/log/" + TAG + "/*.log", config)
                with self.assertRaises(ValueError):
                    file_merge.combine(TAG, old, fragment.replace("HTTP_ENDPOINT", "UNEXPECTED"), recipe)
                with self.assertRaises(ValueError):
                    file_merge.combine(TAG, old, fragment + "\n    file-log-sources: []", recipe)
                copied = {name: "b" * 64 for name in {
                    "configure_private_file", "configure_environment", "configure_load"
                } | file_merge.EXTRA[recipe]}
                copied["merge_source"] = file_merge.digest(fragment)
                directory = f"{MORE}/{recipe}/9d9e2d992cdcb999"
                copied["configure_load"] = file_merge.digest(file_merge.startup_line(directory))
                copied["configure_private_file"] = file_merge.digest(file_merge.private_file(directory))
                form = {
                    **guide, "recipe": recipe, "service": {**guide["service"], "name": MORE},
                    "setup": file_merge.expected_setup(TAG, recipe), "preflight": "read-only",
                    "hashes": copied, "downloads": {"merge_source": copied["merge_source"]},
                }
                receipt = {
                    "base": old, "fragment": fragment, "fileMode": "0600", "directoryMode": "0700",
                    "rejected": file_merge.rejected_controls(recipe, form["service"]),
                    "hashes": copied, "tokenChecks": file_merge.TOKEN_CHECKS,
                }
                process = {"preflight_result": "OK", "merge": receipt}
                loaded = file_merge.provenance(TAG, guide, form, process, recipe)
                self.assertEqual(loaded["hashes"]["configure_source"], file_merge.digest(config))
                for change in ({"service": guide["service"]}, {"setup": {}}, {"platform": "linux_amd64"},
                               {"recipe": file_merge.FILES}, {"downloads": {"merge_source": "wrong"}}):
                    with self.assertRaises(ValueError):
                        file_merge.provenance(TAG, guide, {**form, **change}, process, recipe)
                for change in ({"base": source(True)}, {"fragment": "changed"}, {"hashes": {}}, {"rejected": []}):
                    with self.assertRaises(ValueError):
                        file_merge.provenance(TAG, guide, form, {**process, "merge": {**receipt, **change}}, recipe)
                legacy = f"{MORE}/{recipe}"
                for key, command in (("configure_load", file_merge.startup_line(legacy)),
                                     ("configure_private_file", file_merge.private_file(legacy))):
                    changed = {**copied, key: file_merge.digest(command)}
                    with self.assertRaises(ValueError):
                        file_merge.provenance(TAG, guide, {**form, "hashes": changed},
                                              {**process, "merge": {**receipt, "hashes": changed}}, recipe)

    def test_live_bash_checks_keep_host_name_and_non_shared_inputs_independent(self):
        expected = {
            file_merge.PROM: ["service.namespace", "deployment.environment.name"],
            file_merge.HYBRID: ["HERTZBEAT_OTLP_GRPC_LISTEN_ENDPOINT", "HERTZBEAT_OTLP_HTTP_LISTEN_ENDPOINT"],
            file_merge.HOST: ["service.namespace", "deployment.environment.name", "service.instance.id",
                              "active host service.name"],
        }
        for recipe, failures in expected.items():
            with self.subTest(recipe=recipe), tempfile.TemporaryDirectory() as tmp:
                requested = {"name": MORE, "namespace": "orders", "environment": "dev", "serviceInstanceId": "node"}
                if recipe == file_merge.HYBRID:
                    requested.update(namespace="other", environment="test", serviceInstanceId="changed")
                if recipe == file_merge.PROM:
                    requested.update(serviceInstanceId="127.0.0.1:19502")
                contents, attrs, checks = file_merge.environment(TAG, FILE_ENV, recipe, requested)
                if recipe == file_merge.PROM:
                    self.assertIn("127.0.0.1%3A19502", contents)
                (Path(tmp) / "saved").write_text(contents)
                errors = file_merge.verify_scope(tmp, {"PATH": "/usr/bin:/bin"}, file_merge.guarded_load("./saved"),
                                                 recipe, TAG, attrs, checks)
                self.assertEqual(errors, failures)

    def test_only_appends_entries_and_keeps_existing_scope_and_export(self):
        old, new = source(False), source(True)
        combined = file_merge.combine(TAG, old, new)
        actual = file_merge.sections(combined)
        self.assertEqual(actual[0], file_merge.sections(old)[0])
        for index in range(1, 4):
            self.assertEqual(actual[index], file_merge.sections(old)[index] + "\n" + file_merge.sections(new)[index])
        for altered in (new.replace("billing", "orders"), new.replace(MORE, TAG),
                        new.replace("active.log", "*.log"), new.replace("HTTP_ENDPOINT", "OTHER")):
            with self.assertRaises(ValueError):
                file_merge.combine(TAG, old, altered)

    def test_loaded_file_keeps_original_attributes_and_rejects_conflicting_scopes(self):
        token = "synthetic-value"
        scope = "service.namespace=orders,deployment.environment.name=dev,service.instance.id=node*%252A"
        original = f"""export IDENTITY=edge-{TAG}
export HERTZBEAT_OTEL_RUNTIME_ENABLED=true
export HERTZBEAT_OTEL_HOST_METRICS_ENABLED=false
export HERTZBEAT_OTLP_HTTP_ENDPOINT='http://127.0.0.1:19000/api/otlp'
export HERTZBEAT_OTLP_TOKEN={token}
export OTEL_RESOURCE_ATTRIBUTES=service.name={TAG},{scope}"""
        blocks = {"configure_source": source(False), "configure_environment": original}
        directory = f"{MORE}/{file_merge.FILES}/ebd95d12d6295816"
        load = file_merge.startup_line(directory)
        requested = {"name": MORE, "namespace": "orders", "environment": "dev", "serviceInstanceId": "node*%2A"}
        merge = {
            "configure_environment": file_merge.environment(TAG, original, file_merge.FILES, requested)[0],
            "configure_private_file": file_merge.private_file(directory),
            "configure_load": load,
            "merge_source": source(True),
            "preflight": "read-only check",
        }
        with tempfile.TemporaryDirectory() as tmp:
            env = {"HOME": tmp, "PATH": "/usr/bin:/bin"}
            (Path(tmp) / "wizard.yml").write_text(source(False))
            legacy = Path(tmp) / ".config/hertzbeat" / MORE / file_merge.FILES / "otel.env"
            legacy.parent.mkdir(parents=True)
            legacy.write_text("export HERTZBEAT_OTLP_TOKEN=previous")
            receipt = file_merge.configure(Path(tmp), env, TAG, blocks, merge, token, file_merge.FILES, requested)
            self.assertEqual(legacy.read_text(), "export HERTZBEAT_OTLP_TOKEN=previous")
            self.assertEqual((legacy.parent / "ebd95d12d6295816/otel.env").read_text(), merge["configure_environment"])
            self.assertNotIn(token, repr(receipt))
            self.assertEqual(len(receipt["rejected"]), 3)
            self.assertEqual(receipt["tokenChecks"], ["missing", "empty", "failed"])
            mismatch = original.replace("node*%252A", "node-2%252A")
            wrong = subprocess.run(["bash", "-c", mismatch + "\n" + load + "\nprintf started"],
                                   env=env, text=True, capture_output=True, timeout=5)
            self.assertEqual((wrong.returncode, wrong.stdout, wrong.stderr.splitlines()[0]),
                             (1, "", "FAIL: shared OTEL_RESOURCE_ATTRIBUTES service.instance.id"))
            for previous, name in ((original, TAG), ("", MORE)):
                result = subprocess.check_output(
                    ["bash", "-ec", previous + "\n" + load + '\nprintf "%s" "$OTEL_RESOURCE_ATTRIBUTES"'],
                    env=env, text=True, timeout=5
                )
                self.assertEqual(result, f"service.name={name},{scope}")
        guide = {
            "recipe": "hertzbeat_file_logs",
            "intakeProfileId": "server-direct",
            "platform": "linux_amd64",
            "service": {**requested, "name": TAG},
            "hashes": {"configure_source": file_merge.digest(source(False))},
        }
        form = {
            **guide, "service": {**guide["service"], "name": MORE},
            "setup": {"launch": {"mode": "merge"}, "transport": "http_protobuf",
                      "hybrid": {"pathProfile": "billing", "logPath": f"/var/log/{MORE}/active.log"}},
            "preflight": merge["preflight"], "fragment": merge["merge_source"],
            "hashes": receipt["hashes"], "downloads": {"merge_source": receipt["hashes"]["merge_source"]},
        }
        process = {"merge": receipt, "preflight_result": "OK"}
        proof = file_merge.provenance(TAG, guide, form, process)
        self.assertEqual(proof["hashes"]["configure_source"], file_merge.digest(blocks["configure_source"]))
        for change in ({"service": guide["service"]}, {"fragment": source(False)}, {"downloads": {"merge_source": "wrong"}}):
            with self.assertRaises(ValueError):
                file_merge.provenance(TAG, guide, {**form, **change}, process)
        for change in ({"rejected": []}, {"tokenChecks": []}, {"fileMode": "0644"}, {"hashes": {}}, {"base": source(True)}):
            with self.assertRaises(ValueError):
                file_merge.provenance(TAG, guide, form, {"merge": {**receipt, **change}, "preflight_result": "OK"})

    def test_full_history_excludes_duplicates_gaps_and_cross_delivery(self):
        def records(stages):
            return {"range": {"start": 100, "end": 400}, "rows": [{"body": TAG + "-" + s} for s in stages]}

        data = {"before": records(("initial", "offline", "resumed", "merge-offline", "merge-online")),
                "after": records(("more-new",))}
        file_merge.check_positions(TAG, data, 100, 390)
        for key in ("before", "after"):
            for action in ("duplicate", "skip", "scope", "start", "end"):
                altered = deepcopy(data)
                rows = altered[key]["rows"]
                if action == "duplicate":
                    rows.append(rows[0])
                elif action == "skip":
                    rows.pop()
                elif action == "scope":
                    rows[0]["body"] = TAG + "-wrong"
                else:
                    altered[key]["range"][action] = 200
                with self.assertRaises(ValueError):
                    file_merge.check_positions(TAG, altered, 100, 390)
