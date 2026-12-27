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

"""Verify the existing inventory application's own signals before and after a clean script restart."""

import json
import re

import guidance
import sdk_project
from plan import ROUTES, SIGNALS
from versions import require, sha
from workload import digest

CASES = frozenset({"ruby", "rust", "elixir", "swift", "swift-external", "cpp", "go-http", "go-grpc"})
FILES = {
    "ruby": {"sdk_example": "stock_telemetry.rb"},
    "rust": {"sdk_example": "src/stock_telemetry.rs"},
    "elixir": {"sdk_example": "lib/stock_telemetry.ex"},
    "swift": {"sdk_example": "StockTelemetry.swift"},
    "go": {"start_sdk_initialization": "telemetry.go"},
    "cpp": {"cpp_header": "hertzbeat_otel.hpp"},
}


def check_guide(root, tag, case, arch, route, guide, restart):
    anonymous = case == "swift-external"
    launch = {"mode": "script", "target": "bin/run-orders.sh"} if restart else {"mode": "integrate"}
    if case == "cpp" and not restart:
        launch["target"] = "inventory-api"
    setup = {"transport": "grpc" if case == "go-grpc" else "http_protobuf", "launch": launch}
    require(
        guide["recipe"] == route.recipe and guide["setup"] == setup
        and guide["signals"] == route.statuses(arch, "vm"),
        "Incorrect SDK project parameters",
    )
    guidance.instructions(route, guide, case)
    details = guide["steps"]
    credential = "anonymous" if anonymous else "existing" if restart else "confirmed"
    require(
        details["archive"] is None and details["credential"] == credential
        and details["protectedIds"] == ([] if anonymous else ["configure_exporter"])
        and details["files"] == ({} if restart else FILES[route.source])
        and details["navigation"] == (["configure", "send"] if restart else ["project", "configure", "send"]),
        "Wrong SDK credential boundary, project file or reading order",
    )
    guidance.launch_steps({
        **details, "recipe": route.recipe, "hashes": guide["hashes"], "mode": launch["mode"],
        "launch": launch, "platform": guide["platform"], "name": guide["service"]["name"],
    })
    views = ["parameters", "destination", "mobile", "mobile-check", "help", "received-receipt"]
    if credential == "confirmed":
        views.append("confirm")
    for view in views:
        require((root / "screens" / f"{tag}-{view}.png").stat().st_size > 0, "Missing project view " + view)


def check_runtime(case, arch, guide, runtime, first, check_versions):
    name = case.split("-")[0]
    if name in sdk_project.ENTRY:
        project = sdk_project
        source = sha(project.ORIGINAL[name])
    else:
        import project_native as project

        source = project.original_hash(name)

    anonymous = case == "swift-external"
    grpc = case == "go-grpc"
    service = guide["service"]["name"]
    entry = project.ENTRY[name]
    original = sdk_project.original_script(entry)
    commands = runtime["commands"]
    require(
        runtime["arch"] == arch and runtime["framework"] == name and runtime["tag"] == service
        and runtime["protocol"] == ("grpc" if grpc else "http/protobuf")
        and runtime["anonymous"] is anonymous and runtime["output"] == sdk_project.OUTPUT
        and runtime["entry"] == entry and runtime["original"] == source
        and runtime["originalLauncher"] == digest(original)
        and re.fullmatch("[a-f0-9]{64}", runtime["program"]) and commands == guide["hashes"],
        "Different project, entry point, or clipboard",
    )
    check_versions(name, arch, "grpc" if grpc else "http", runtime["versions"])
    if name == "elixir":
        require("Erlang/OTP 29" in runtime["versions"]["runtime"], "Wrong project OTP")
    if first is None:
        pins = project.PINS[name]
        require(
            commands == {**pins, "configure_exporter": commands["configure_exporter"]}
            and runtime["launcher"] == digest(original),
            "Unreviewed project source or script",
        )
        return
    relative = service + "/" + commands["configure_exporter"][:16]
    loader = f'otel_dir="$HOME/.config/hertzbeat/{relative}"\n. "$otel_dir/otel.env"'
    require(
        runtime["cleanRestart"] is True and runtime["script"] is True
        and runtime["program"] == first["program"] and runtime["versions"] == first["versions"]
        and commands.keys() == {"configure_exporter", "configure_private_file", "configure_launcher", "send_launch"}
        and commands["configure_exporter"] == first["commands"]["configure_exporter"]
        and commands["configure_launcher"] == digest(loader)
        and commands["send_launch"] == digest("./bin/run-orders.sh")
        and runtime["launcher"] == digest(original.replace("\nexec ", "\n" + loader + "\nexec ")),
        "Different build or missing script restart",
    )


def check_reservation(records, runtime):
    """Bind the readback to the trace printed by this invocation, when the project emits one."""
    launched = runtime["launchedAt"]
    trace = records["traces"]
    sample = trace["sample"]
    if runtime["framework"] in sdk_project.ENTRY:
        trace_id = runtime.get("traceId")
        require(
            isinstance(trace_id, str) and re.fullmatch("[a-f0-9]{32}", trace_id) and int(trace_id, 16)
            and sample["traceId"] == trace_id,
            "Missing or mismatched reservation program trace",
        )
    else:
        require(runtime["framework"] in ("go", "cpp") and "traceId" not in runtime, "Unexpected program trace")
        trace_id = sample["traceId"]
    spans = [r for r in trace["rows"] if r["span_name"] == "reserveStock"]
    require(
        sample["marker"] == "reserveStock" and re.fullmatch("[a-f0-9]{32}", trace_id) and int(trace_id, 16)
        and len(spans) == 1 and spans[0]["trace_id"] == trace_id
        and re.fullmatch("[a-f0-9]{16}", spans[0]["span_id"]) and int(spans[0]["span_id"], 16)
        and int(spans[0]["timestamp"]) // 1_000_000 >= launched,
        "Expected one new reserveStock span",
    )
    if "logs" in records:
        log = records["logs"]
        body = "Started reserveStock"
        rows = [r for r in log["rows"] if r["body"] == body]
        require(
            log["sample"]["marker"] == body and log["sample"]["traceId"] == trace_id
            and len(rows) == 1 and rows[0]["trace_id"] == trace_id and rows[0]["span_id"] == spans[0]["span_id"]
            and int(rows[0]["timestamp"]) // 1_000_000 >= launched,
            "Reservation log does not belong to the operation span",
        )
    if "metrics" in records:
        counter = records["metrics"]
        metric = counter["sample"]
        require(
            metric["metric"] == "hertzbeat_operation_calls_total"
            and type(metric["value"]) is int and metric["value"] == 1
            and counter["rows"] and all(
                type(row["greptime_value"]) in (int, float) and row["greptime_value"] == 1
                and int(row["greptime_timestamp"]) >= launched for row in counter["rows"]
            ),
            "Incorrect reservation counter",
        )
    return trace_id


def validate(root, case, tag, arch, route, *, guide_reader, readback, check_versions):
    """Check the original scope on restart and a distinct receipt window for every launch."""
    require(case in route.cases and route.has_sender_job(arch), "Unexpected native SDK case or architecture")
    facts = root / "facts"
    name = tag + "-project"
    signals = {SIGNALS[k] for k in route.rendered(arch, "vm").upper()}
    rounds = [(name, case, route)]
    if case == "swift-external":
        direct = next(r for r in ROUTES if "swift" in r.cases)
        rounds.append((name + "-direct", "swift", direct))
    rounds.append((name + "-restart", case, route))
    tags = [key for key, _, _ in rounds]
    files = {f"{key}-received-{s}-explore.json" for key in tags for s in signals}
    require({p.name for p in facts.glob(name + "-*-explore.json")} == files, "Incomplete SDK project results")
    expected_status = {s: "received" if s in signals else "unsupported" for s in SIGNALS.values()}

    def load(key, suffix):
        return json.loads((facts / f"{key}-{suffix}.json").read_text())

    first, service, detected, traces = None, None, 0, set()
    for key, current, path in rounds:
        switch = current != case
        restart = key == name + "-restart"
        profile = "external-none" if current == "swift-external" else "server-direct"
        guide = guide_reader(root, key, arch, profile, service_name=key if switch else name)
        require(all(guide["service"][k] for k in ("namespace", "environment", "serviceInstanceId")), "Missing SDK scope")
        if restart:
            require(guide["service"] == service, "Changed SDK scope on restart")
        check_guide(root, key, current, arch, path, guide, restart)
        runtime, receipt = load(key, "runtime"), load(key, "received-receipt")
        check_runtime(current, arch, guide, runtime, first if restart else None, check_versions)
        if switch:
            require(
                runtime.get("switchProfile") is True and runtime["program"] == first["program"]
                and runtime["versions"] == first["versions"]
                and runtime["commands"]["configure_exporter"] != first["commands"]["configure_exporter"],
                "Swift profile switch did not reuse the original build with a new exporter",
            )
        if first is None:
            first, service = runtime, guide["service"]
        window = receipt["context"]
        require(
            detected < runtime["preparedAt"] <= window["startedAt"] <= runtime["launchedAt"]
            <= receipt["detectedAt"] <= window["windowEndAt"] == window["startedAt"] + 120_000
            and receipt["polling"]["decision"] == "complete"
            and {s: item["status"] for s, item in receipt["signals"].items()} == expected_status,
            "Unproven project launch or receipt window",
        )
        records = {}
        for signal in signals:
            expected = (signal, key + "-received")
            actual = readback(root, facts / f"{key}-received-{signal}-explore.json", guide)
            require(actual == expected, "Wrong project signal")
            records[signal] = load(key, f"received-{signal}-sql")
        current_trace = check_reservation(records, runtime)
        require(current_trace not in traces, "Restart reused an earlier trace")
        traces.add(current_trace)
        detected = receipt["detectedAt"]
