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

"""Exercise the rejection side of merge evidence verification."""

import unittest
from copy import deepcopy

import collector_merge
import file_merge


def fixture(recipe):
    source = "hb-case"
    name = source + "-more"
    relay = recipe in collector_merge.RELAY
    fragment = "merge_" + recipe if relay else "merge_source"
    keys = ["configure_private_file", "configure_environment", "configure_load", "merge_pipeline", fragment]
    if relay:
        keys.append("configure_source")
    hashes = {k: str(i) * 64 for i, k in enumerate(keys, 1)}
    directory = f"{name}/{recipe}/9d9e2d992cdcb999"
    hashes["configure_private_file"] = file_merge.digest(file_merge.private_file(directory))
    hashes["configure_load"] = file_merge.digest(file_merge.startup_line(directory, "HERTZBEAT_TOKEN"))
    launch = {"mode": "merge"}
    if recipe in collector_merge.TARGETS:
        launch["target"] = collector_merge.TARGETS[recipe]
    original = {
        "service": {"name": source, "environment": "dev"}, "recipe": recipe,
        "platform": "linux_arm64", "intakeProfileId": "server-direct",
    }
    form = {
        **original, "service": {"name": name, "environment": "dev"}, "hashes": hashes, "downloads": hashes.copy(),
        "setup": {"transport": "http_protobuf", "launch": launch},
    }
    before = {
        "pid": 17, "file": "existing", "config": "a" * 64, "exe": "test", "sha256": "c" * 64, "hasRelayToken": False
    }
    after = {**before, "pid": 23, "config": "b" * 64, "hasRelayToken": not relay}
    marker = name + ("-rfc5424" if recipe == "syslog" else "-forwarded")
    return original, form, {
        "loaded": {"mode": 0o600, "parentMode": 0o700, "prepare": hashes["configure_private_file"],
                   "tokenChecks": ["missing", "empty", "failed"],
                   "environment": hashes["configure_environment"], "load": hashes["configure_load"]},
        "prior": before, "updated": after,
        "applied": {"original": before["config"], "updated": after["config"], "previous": name + "-previous",
                    "current": marker, "file": "existing", "relay": relay, "fragment": hashes[fragment],
                    "pipeline": hashes["merge_pipeline"]},
        "journal": {"private": True, "logger": "util-linux 2.39.3", "rejected": marker + "-unmatched"},
        "received-logs-sql": {"sample": {"marker": marker, "exclude": marker + "-unmatched"},
                              "rows": [{"body": marker}]},
    }


class ExistingSenderTest(unittest.TestCase):
    def test_matching_clipboard_and_loaded_hashes_cannot_hide_an_unscoped_path(self):
        for recipe in collector_merge.SENDERS:
            _, form, facts = fixture(recipe)
            for suffix in ("", "/0000000000000000"):
                directory = f"hb-case-more/{recipe}{suffix}"
                for key, field, command in (
                    ("configure_private_file", "prepare", file_merge.private_file(directory)),
                    ("configure_load", "load", file_merge.startup_line(directory, "HERTZBEAT_TOKEN")),
                ):
                    with self.subTest(recipe=recipe, key=key, suffix=suffix):
                        changed = {**form["hashes"], key: file_merge.digest(command)}
                        loaded = {**facts["loaded"], field: changed[key]}
                        with self.assertRaises(ValueError):
                            collector_merge.validate_sender({**form, "hashes": changed},
                                                            {**facts, "loaded": loaded}.__getitem__)

    def test_contrib_requires_sent_resources_to_match_the_visible_application_scope(self):
        service = {"name": "orders", "namespace": "shop", "environment": "prod", "serviceInstanceId": "worker"}
        visible = {"service.name": "orders", "service.namespace": "shop",
                   "deployment.environment.name": "prod", "service.instance.id": "worker"}
        batch = {"resources": visible, "displayedResources": visible, "control": "none"}
        collector_merge.check_upstream(service, batch)
        for key in visible:
            changed = {**visible, key: "other"}
            for field in ("resources", "displayedResources"):
                with self.subTest(field=field, key=key), self.assertRaisesRegex(ValueError, "Contrib"):
                    collector_merge.check_upstream(service, {**batch, field: changed})
        with self.assertRaisesRegex(ValueError, "Contrib"):
            collector_merge.check_upstream(service, {"resources": visible, "control": "none"})

    def test_rejects_stale_pipeline_token_leak_changed_program_and_replays(self):
        for recipe in collector_merge.SENDERS:
            original, form, facts = fixture(recipe)
            collector_merge.validate_form(original, form, "http")
            collector_merge.validate_sender(form, facts.__getitem__)
            with self.assertRaises(ValueError):
                collector_merge.validate_form(original, form, "grpc")
            with self.assertRaises(ValueError):
                collector_merge.validate_form(original, {**form, "service": original["service"]}, "http")
            defects = [
                ("loaded", "mode", 0o644), ("loaded", "load", "wrong"),
                ("loaded", "tokenChecks", []),
                ("prior", "pid", facts["updated"]["pid"]), ("prior", "hasRelayToken", True),
                ("updated", "exe", "bash"), ("updated", "exe", "env"),
                ("updated", "sha256", "d" * 64), ("updated", "hasRelayToken", not facts["updated"]["hasRelayToken"]),
                ("updated", "config", facts["prior"]["config"]), ("applied", "fragment", "unrelated"),
                ("received-logs-sql", "rows", facts["received-logs-sql"]["rows"] * 2),
            ]
            if recipe == "syslog":
                defects.append(("journal", "private", False))
            if recipe == "opentelemetry_collector":
                defects.append(("applied", "pipeline", "missing"))
            for obj, key, value in defects:
                bad = deepcopy(facts)
                bad[obj][key] = value
                with self.subTest(recipe=recipe, section=obj, field=key), self.assertRaises(ValueError):
                    collector_merge.validate_sender(form, bad.__getitem__)
