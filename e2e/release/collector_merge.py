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

"""Evidence checks for real existing senders before and after a wizard merge."""

import json
import re

import assets
import file_merge
from versions import require

RELAY = {"logstash", "fluent_bit", "fluentd", "syslog"}
SENDERS = RELAY | {"opentelemetry_collector", "vector"}
TARGETS = {"fluent_bit": "orders.api", "syslog": "orders", "vector": "checkout"}


def check_upstream(service, batch):
    expected = {
        "service.name": service["name"], "service.namespace": service["namespace"],
        "deployment.environment.name": service["environment"], "service.instance.id": service["serviceInstanceId"],
    }
    require(batch.get("control") == "none" and batch.get("resources") == batch.get("displayedResources") == expected,
            "Contrib upstream resource attributes differ from the guide")


def validate_form(original, form, wire):
    recipe = form["recipe"]
    target = TARGETS.get(recipe)
    launch = {"mode": "merge", **({"target": target} if target else {})}
    scope = original["service"]
    require(
        form["service"] == {**scope, "name": scope["name"] + "-more"}
        and all(form[k] == original[k] for k in ("recipe", "platform", "intakeProfileId"))
        and form["setup"]["transport"] == ("grpc" if wire == "grpc" else "http_protobuf")
        and form["setup"]["launch"] == launch,
        "Different merge scope, target, platform or protocol",
    )
    hashes = form["hashes"]
    require(all(re.fullmatch("[0-9a-f]{64}", v) for v in hashes.values()), "Invalid merge clipboard digest")
    download = "configure_source" if recipe in RELAY else "merge_source"
    require(hashes[download] == form["downloads"][download], "Downloaded configuration differs from the copy")


def validate_sender(form, read):
    recipe, hashes = form["recipe"], form["hashes"]
    relay = recipe in RELAY
    file_merge.validate_saved_environment(form, "HERTZBEAT_TOKEN")
    require(
        read("loaded") == {
            "mode": 0o600, "parentMode": 0o700,
            "tokenChecks": ["missing", "empty", "failed"],
            "prepare": hashes["configure_private_file"],
            "environment": hashes["configure_environment"],
            "load": hashes["configure_load"],
        },
        "Missing protected environment or different credentials script",
    )
    before, after, change = read("prior"), read("updated"), read("applied")
    require(
        before["pid"] > 0 and after["pid"] > 0 and before["pid"] != after["pid"]
        and before["exe"] == after["exe"] and before["sha256"] == after["sha256"]
        and re.fullmatch("[a-f0-9]{64}", after["sha256"])
        and before["file"] == change["file"] == after["file"]
        and before["config"] == change["original"] and after["config"] == change["updated"]
        and before["config"] != after["config"] and before["hasRelayToken"] is False
        and after["hasRelayToken"] is (not relay) and change["relay"] is relay,
        "Expected the original program with the merged file and credentials only on the exporter",
    )
    fragment = "merge_" + recipe if relay else "merge_source"
    require(change["fragment"] == hashes[fragment], "Unrelated merge fragment")
    require(change["previous"] and change["previous"] != change["current"], "No distinct output before the merge")
    logged = read("received-logs-sql")
    require(
        len(logged["rows"]) == 1 and logged["sample"]["marker"] == change["current"]
        and change["current"] in logged["rows"][0]["body"] and change["previous"] not in logged["rows"][0]["body"],
        "Unrelated log or replay from the previous sender",
    )
    if recipe == "opentelemetry_collector":
        require(change["pipeline"] == hashes["merge_pipeline"], "Pipeline was not connected to the selected exporter")
        return
    name = form["service"]["name"]
    require(change["previous"] == name + "-previous" and change["current"] == name + (
        "-rfc5424" if recipe == "syslog" else "-forwarded"
    ), "Different input after merge")
    if recipe == "syslog":
        local = read("journal")
        require(
            local["private"] is True and "2.39.3" in local["logger"]
            and local["rejected"] == change["current"] + "-unmatched" == logged["sample"]["exclude"],
            "Missing private logger and rsyslog tag filter",
        )


def validate(root, tag, guide, arch, case, *, readback, check_sender, check_install):
    base = "hb-merge-" + tag
    facts = root / "facts"
    wire = "grpc" if case.endswith("-grpc") else "http"

    def read(key):
        return json.loads((facts / f"{base}-{key}.json").read_text())

    form = read("guide")
    recipe = form["recipe"]
    validate_form(guide, form, wire)
    validate_sender(form, read)
    for view in ("fields", "guide"):
        require((root / "screens" / f"{base}-{view}.png").stat().st_size > 0, "Missing merge guide")
    if recipe in RELAY:
        check_install(form, read("installation"), arch)
        process = read("contrib")
        require(process["config"] == form["hashes"]["configure_source"]
                and process["hasRelayToken"] is True and process["exe"] == "otelcol-contrib"
                and process["sha256"] == assets.pin("contrib", arch)["executableSha256"],
                "Changed relay configuration, runtime or token boundary")
    if recipe != "syslog":
        tool = "contrib" if recipe == "opentelemetry_collector" else recipe.replace("_", "-")
        require(read("updated")["sha256"] == assets.pin(tool, arch)["executableSha256"], "Changed sender after merge")
    else:
        require(read("updated")["exe"] == "rsyslogd", "Missing local rsyslog daemon")
    readback(root, facts / (base + "-received-logs-explore.json"), form)
    if recipe == "opentelemetry_collector":
        prior = check_sender(read, "previous", wire)
        current = check_sender(read, "forwarded", wire)
        for phase, batch in (("previous", prior), ("forwarded", current)):
            check_upstream(form["service"], batch)
            require((root / "screens" / f"{base}-upstream-{phase}.png").stat().st_size > 0, "Missing sender scope")
        require(read("applied")["previous"] == prior["log"] and read("applied")["current"] == current["log"],
                "Different Contrib input or output")
        for signal in ("metrics", "traces"):
            readback(root, facts / f"{base}-received-{signal}-explore.json", form)
        metric = read("received-metrics-sql")["sample"]
        trace = read("received-traces-sql")["sample"]
        require(metric["metric"] == current["metric"] and metric["value"] == current["value"]
                and trace["traceId"] == current["traceId"] == read("received-logs-sql")["sample"]["traceId"]
                and trace["marker"] == current["span"], "Mixed Contrib batches")
