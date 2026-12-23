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

"""Reject missing cases and unproven signals. Only typed test artifacts leave the runner."""

import csv
import hashlib
import json
import re
import shutil
import sys
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import assets
import collector_merge
import file_merge
import guidance
import operations
import sdk
import sdk_project_proof
import unit_files
from plan import (
    CONTRIB,
    DIRECT,
    FIRST_RUN_SCOPES,
    HYBRID,
    LAUNCHES,
    PATHS,
    ROUNDS,
    ROUTES,
    SIGNALS,
    VIA_COLLECTOR,
    browser_cases,
    catalog_gaps,
    coverage,
    groups,
    guide_results,
    jobs,
)
from versions import (
    DEPS,
    GO,
    GREPTIME,
    REQUIRED,
    ROOT,
    TARGETS,
    candidate,
    policy,
    require,
    save,
    sha,
    source,
)

CASES = {case: r for r in PATHS for case in r.cases}
SAFE = re.compile(r"[a-zA-Z0-9_.-]+")
SECRET = re.compile(
    rb"(?i)bearer(?:\s+|%20)\S+|eyJ[\w-]{10,}\.[\w-]+\.|(?:set-cookie|cookie|password|authorization)\s*[:=]"
)
BAD = (KeyError, ValueError, TypeError, OSError, IndexError)


def load(path):
    return json.loads(path.read_text())


def validate_rows(rows, service, window, signal):
    stamps = set()
    for row in rows:
        stamp = int(row["greptime_timestamp"]) if signal == "metrics" else int(row["timestamp"]) // 1_000_000
        stamps.add(stamp)
        require(
            window["start"] <= stamp <= window["end"] and row["service_name"] == service["name"],
            "Unrelated data",
        )
        if signal == "metrics":
            require(
                row["service_namespace"] == service["namespace"]
                and row["deployment_environment_name"] == service["environment"]
                and row["service_instance_id"] == service["serviceInstanceId"]
                and row["hertzbeat_workspace_id"] == "default",
                "Unscoped metric",
            )
        else:
            attrs = row["resource_attributes"]
            if isinstance(attrs, str):
                attrs = json.loads(attrs)
            require(
                attrs["service.namespace"] == service["namespace"]
                and attrs["deployment.environment.name"] == service["environment"]
                and attrs["service.instance.id"] == service["serviceInstanceId"]
                and attrs["hertzbeat.workspace_id"] == "default",
                "Unscoped log or trace",
            )
    return stamps


def check_caller_parent(calls, by_id, outside):
    first = calls["records"][0]
    caller = {
        "name": first["caller"],
        "namespace": calls["namespace"],
        "environment": calls["primary"],
        "serviceInstanceId": first["caller"] + "-" + calls["primary"],
    }
    before = {"start": calls["start"] - 30000, "end": calls["start"] - 1}
    require("FROM hertzbeat_otlp_traces " in outside["sql"], "Missing historical query")
    validate_rows(outside["rows"], caller, before, "traces")
    parent = by_id[first["traceId"]]["parent_span_id"]
    matches = [
        row for row in outside["rows"] if row["trace_id"] == first["traceId"] and row["span_id"] == parent
    ]
    require(len(matches) == 1 and re.fullmatch("[a-f0-9]{16}", parent), "Missing cross-window parent")
    operations.same(matches[0], span_name="POST /checkout")


def validate_readback(root, file, guide, *, expected_environment="vm"):
    prefix = file.name.removesuffix("-explore.json")
    data = load(file)
    sample = data["sample"]
    signal = sample["signal"]
    service = guide["service"]
    window = data["range"]
    require(
        data["service"] == service and data["status"] == 200 and re.fullmatch("[a-f0-9]{64}", data["sha256"]),
        "Bad Explore response",
    )
    require(
        prefix.endswith("-" + signal) and 0 <= window["end"] - window["start"] <= 120_000, "Bad query window"
    )
    suffix = prefix.removesuffix("-" + signal)
    facts = root / "facts"
    receipt = load(facts / (suffix + "-receipt.json"))
    refreshed = facts / (suffix + "-refreshed-" + signal + "-receipt.json")
    sql = facts / (prefix + "-sql.json")
    if refreshed.is_file():
        previous, receipt = receipt, load(refreshed)
        require(
            previous["context"] == receipt["context"]
            and previous["detectedAt"] < receipt["detectedAt"]
            and previous["signals"][signal]["status"] == "received",
            "Refresh changed the original receipt",
        )
        validate_sql(sql, previous, sample, service)
        sql = facts / (suffix + "-refreshed-" + signal + "-sql.json")
    require(
        receipt["context"]["service"] == service
        and receipt["context"]["startedAt"] == window["start"]
        and receipt["context"]["recipeId"] == guide["recipe"]
        and receipt["context"]["platform"] == guide["platform"]
        and receipt["context"]["environment"] == expected_environment
        and receipt["context"]["intakeProfileId"] == guide["intakeProfileId"]
        and window["end"] == min(receipt["detectedAt"], receipt["context"]["windowEndAt"])
        and receipt["signals"][signal]["status"] == "received",
        "Unrelated receipt",
    )
    validate_sql(sql, receipt, sample, service)
    for name in ("href", "query"):
        url = urlparse(data[name])
        require(not url.netloc and url.path.startswith("/"), "External evidence link")
        args = parse_qs(url.query)
        if name == "href":
            require(
                url.path == "/explore"
                and args.get("signal") == [signal]
                and args.get("intakeProfileId") == [guide["intakeProfileId"]],
                "Wrong Explore destination",
            )
            if signal == "metrics":
                selected = parse_qs(url.query, keep_blank_values=True).get("query")
                if selected is None:
                    require(
                        (root / "screens" / (prefix + "-catalog.png")).is_file()
                        and (root / "screens" / (prefix + "-catalog.png")).stat().st_size > 0,
                        "Missing metric selection",
                    )
                else:
                    require(selected == [sample["metric"]], "Handoff opened a different metric")
        elif signal == "metrics":
            require(
                url.path == "/api/ingestion/otlp/metrics/console"
                and args.get("query") == [sample["metric"]]
                and parse_qs(url.query, keep_blank_values=True).get("temporalAggregation") == ["rollup_samples:raw"],
                "Missing measured Explore samples in the receipt window",
            )
        else:
            require(url.path == "/api/" + signal + "/list", "Wrong Explore endpoint")
        expect = {
            "serviceName": service["name"],
            "serviceNamespace": service["namespace"],
            "environment": service["environment"],
            "instance": service["serviceInstanceId"],
            **window,
        }
        require(all(args.get(k) == [str(v)] for k, v in expect.items()), "Unscoped Explore query")
    require((root / "screens" / (prefix + ".png")).stat().st_size > 0, "No browser evidence")
    return signal, suffix


def check_http_order(tag, sample, rows, *, business):
    """Require the successful client request for the selected program, including the full path."""
    path = ("/warehouse/orders/" if business else "/orders/") + tag
    attributes = [
        row for row in rows
        if row["trace_id"] == sample["traceId"]
        and row["span_attributes"].get("http.response.status_code") == 200
        and urlparse(row["span_attributes"].get("url.full", "")).path == path
    ]
    require(
        sample.get("marker") == path and sample.get("detail") is True
        and re.fullmatch(r"[a-f0-9]{16}", sample.get("spanId", ""))
        and len(attributes) == 1 and attributes[0]["span_id"] == sample["spanId"],
        "Wrong HTTP order",
    )


def validate_sql(path, receipt, sample, service):
    signal = sample["signal"]
    read = load(path)
    window = {
        "start": receipt["context"]["startedAt"],
        "end": min(receipt["context"]["windowEndAt"], receipt["detectedAt"]),
    }
    require(read["range"] == window, "No matching SQL window")
    require(
        read["sample"] == sample and read["service"] == service and read["rows"] and not read["empty"],
        "Wrong SQL scope",
    )
    require(read["sql"].startswith("SELECT ") and service["name"] in read["sql"], "Bad readback")
    latest = receipt["signals"][signal]["lastReceivedAt"]
    require(read["latest"] == latest and window["start"] <= latest <= window["end"], "Bad last receipt")
    stamps = validate_rows(read["rows"], service, window, signal)
    if sample.get("last") is not False:
        require(latest in stamps, "No record for the receipt time")
    if "exclude" in sample:
        require(sample["exclude"] not in json.dumps(read["rows"]), "Excluded data was ingested")
    if signal == "metrics":
        require('FROM "' + sample["metric"] + '"' in read["sql"], "Wrong metric")
        if "value" in sample:
            require(sample["value"] in [r["greptime_value"] for r in read["rows"]], "Wrong metric value")
    else:
        require(sample.get("marker") or sample.get("traceId"), "No unique log or span")
        require("FROM hertzbeat_otlp_" + signal + " " in read["sql"], "Wrong SQL table")
        require(
            any(
                (
                    sample.get("marker", "") in str(r.get("body", r.get("span_name")))
                    or sample.get("detail")
                    and sample["marker"] in str(r.get("span_attributes"))
                )
                and ("traceId" not in sample or r["trace_id"] == sample["traceId"])
                for r in read["rows"]
            ),
            "Wrong record",
        )


def validate_process(files, arch, build, guide):
    checks = guide["steps"].get("checks")
    require(checks, "Missing collector preflight")
    digest = hashlib.sha256(checks.encode()).hexdigest()
    copied = guide["hashes"]
    processes = [load(p) for p in sorted(files)]
    require(processes and processes[-1].get("stopped"), "No clean stop")
    children = []
    for row in processes:
        if row.get("stopped"):
            continue
        require(
            row.get("preflight") == digest
            and row.get("wizard") == copied["configure_source"]
            and row.get("environment") == copied["configure_environment"]
            and row.get("launcher") == copied["start_collector"],
            "The JVM loaded different files or startup commands",
        )
        fresh = build["fresh"]
        require(
            row["native_arch"] == arch and row["java"] == row["ppid"] and row["go"] != row["java"],
            "Wrong JVM or CPU",
        )
        require(
            row["hashes"] == [fresh["sha256"]] * 4 and all(row[key] == val for key, val in fresh.items()),
            "Runtime provenance mismatch",
        )
        children.append((row["java"], row["go"]))
    require(len(children) > 0 and len({g for _, g in children}) == len(children), "Missing Go process")
    return children


def executable(name, arch):
    return assets.pin(name, arch)["executableSha256"]


def check_versions(framework, arch, wire, versions):
    """Check the versions measured inside the actual process or installed client."""
    runtime = versions.get("runtime", "")
    if framework in sdk.SDK:
        valid = sdk.VERSIONS[framework] in runtime and versions.get("sdk") == sdk.SDK[framework]
    elif framework == "dotnet":
        valid = (
            runtime == "Microsoft.AspNetCore.App 10.0.16"
            and versions.get("agent") == "1.20.0"
            and versions.get("archive") == assets.pin("dotnet-agent", arch)["sha256"]
        )
    elif framework in {"java", "spring"}:
        valid = (
            runtime.startswith('openjdk version "25.0.5.1"')
            and versions.get("agent") == "2.34.0"
            and versions.get("agentSHA256") == assets.pin("java-agent", arch)["sha256"]
        )
    elif framework in {"node", "express"}:
        valid = (
            runtime == "v22.24.0"
            and versions.get("express") == ("5.3.0" if framework == "express" else None)
            and re.fullmatch("[a-f0-9]{64}", versions.get("packageLock", ""))
            and versions.get("@opentelemetry/api") == "1.10.0"
            and versions.get("@opentelemetry/auto-instrumentations-node") == "0.84.1"
        )
    elif framework == "go":
        valid = runtime == f"go version go{GO} linux/{arch}" and versions.get("modules") == [
            "go.opentelemetry.io/otel@v1.48.0",
            "go.opentelemetry.io/otel/sdk@v1.48.0",
            "go.opentelemetry.io/otel/sdk/metric@v1.48.0",
            "go.opentelemetry.io/otel/sdk/log@v1.48.0",
            "go.opentelemetry.io/contrib/exporters/autoexport@v0.73.0",
        ]
    elif framework in {"django", "flask"}:
        pins = dict(
            re.findall(
                r"^([\w.-]+)==([\w.-]+)",
                Path(__file__).with_name("python-preview.txt").read_text().lower(),
                re.MULTILINE,
            )
        )
        packages = (
            framework,
            "opentelemetry-distro",
            "opentelemetry-exporter-otlp",
            "opentelemetry-instrumentation-logging",
        )
        valid = runtime.startswith("Python 3.12.") and all(versions.get(n) == pins[n] for n in packages)
    elif framework in {"php", "laravel"}:
        deps = versions.get("packages", {})
        plugin = "open-telemetry/opentelemetry-auto-"
        valid = (
            runtime.endswith(" 1.5.0")
            and re.fullmatch("[a-f0-9]{64}", versions.get("composerLock", ""))
            and deps.get("open-telemetry/sdk") == "1.19.0"
            and deps.get("guzzlehttp/guzzle") == "8.8.1"
            and (wire != "grpc" or deps.get("grpc/grpc") == "1.86.1")
            and (
                deps.get(plugin + "psr18") == "1.5.0"
                if framework == "php"
                else deps.get(plugin + "laravel") == "1.12.0" and deps.get("laravel/framework") == "13.48.0"
            )
        )
    else:
        valid = False
    require(valid, "Different runtime or instrumentation version")


def check_contrib_install(guide, installed, arch):
    pin = assets.pin("contrib", arch)
    require(
        installed
        == {
            "command": guide["hashes"]["install_contrib"],
            "url": pin["url"],
            "archive": pin["sha256"],
            "executable": pin["executableSha256"],
            "mode": 0o700,
            "version": "0.167.0",
        },
        "The local Contrib installation does not match the copied installer or native archive",
    )


def validate_relay(proof, tag, arch):
    p = load(proof / (tag + "-contrib.json"))
    require(
        p["pid"] > 0
        and p["exe"] == "otelcol-contrib"
        and p["hasRelayToken"] is True
        and p["sha256"] == executable("contrib", arch),
        "Missing authenticated Contrib process",
    )


def validate_client(proof, tag, case, arch, route, matches, runtime="runtime"):
    def fact(key):
        return load(proof / f"{tag}-{key}.json")

    def process(key, name, artifact):
        p = fact(key)
        require(
            p["pid"] > 0 and p["exe"] == name and p["sha256"] == executable(artifact, arch),
            "Missing client executable evidence",
        )
        return p["pid"]

    wire = "grpc" if case.endswith("-grpc") else "http"
    if route.path in {DIRECT, VIA_COLLECTOR}:
        client = fact(runtime)
        require(
            client["arch"] == arch
            and client["tag"] == tag
            and client["versions"]
            and client["framework"] == case.split("-")[0]
            and client["protocol"] == ("grpc" if wire == "grpc" else "http/protobuf"),
            "Wrong SDK or transport",
        )
        check_versions(client["framework"], arch, wire, client["versions"])
        trace_ids = set()
        for signal, prefix in matches:
            sample = load(proof / (prefix + "-" + signal + "-explore.json"))["sample"]
            if signal in {"logs", "traces"}:
                trace_ids.add(sample["traceId"])
            if signal == "traces" and route.source in {"java", "nodejs", "dotnet", "php"}:
                check_http_order(tag, sample, load(proof / (prefix + "-traces-sql.json"))["rows"],
                                 business=case == "spring-script-http" or runtime != "runtime")
            if signal == "metrics":
                if route.source in {"java", "nodejs", "dotnet", "python", "go"}:
                    metric, value = "http_server_request_duration_seconds_count", 1
                    if route.source == "python":
                        metric = "http_server_duration_milliseconds_count"
                    if route.source == "go":
                        metric, value = "hb_order_response_size", client["versions"].get("value")
                    require(
                        sample.get("metric") == metric
                        and type(value) is int
                        and value > 0
                        and type(sample.get("value")) is int
                        and sample["value"] == value,
                        "Wrong order metric",
                    )
                elif "value" in client:
                    require(client["value"] == sample["value"], "Wrong sample measurement")
        require(
            len(trace_ids) == 1
            and re.fullmatch(r"[0-9a-f]{32}", next(iter(trace_ids)))
            and "0" * 32 not in trace_ids
            and (client["traceId"] in trace_ids or route.source == "python" and client["traceId"] is None),
            "Broken trace correlation",
        )
    if route.path == CONTRIB:
        validate_relay(proof, tag, arch)
        if route.source == "opentelemetry_collector":
            require(fact("send-" + wire)["wire"] == wire, "Wrong Contrib transport")
        if route.source == "logstash":
            process("jvm", "java", "logstash")
        if route.source in ("fluentd", "fluent_bit"):
            process(
                "sender", "ruby" if route.source == "fluentd" else "fluent-bit", route.source.replace("_", "-")
            )
            cursor = fact("cursor")
            require(len(cursor["rows"]) == 2, "Inconsistent log delivery")
            if route.source == "fluentd":
                version = dict(fact("guide")["versions"]).get("Fluentd")
                require(
                    version == "1.20.1" and cursor.get("version") == f"fluentd {version}",
                    "Unexpected Fluentd guide or CLI version",
                )
    if case.startswith("quick-"):
        require(
            fact("cleanup") == {"removed": True, "sha256": fact("guide")["hashes"]["cleanup_telemetrygen"]},
            "Generator cleanup not tested",
        )
        guidance.generator(fact("guide"), fact("telemetrygen"))
    if case == "nginx":
        process("nginx", "nginx", "nginx")
        sent = fact("requests")
        rows = fact("received-logs-sql")["rows"]
        require(
            f'"GET /{tag}-before HTTP/1.1" 204 ' in sent["before"]
            and f'"GET /{tag}-access HTTP/1.1" 204 ' in sent["access"]
            and len(rows) == 1
            and rows[0]["body"] == sent["access"],
            "Missing, unrelated or duplicated NGINX access line",
        )
    if case == "vector":
        require(
            process("vector1", "vector", "vector") != process("vector2", "vector", "vector"),
            "No Vector restart",
        )
        lines = [json.loads(r["body"])["message"] for r in fact("offset-final")["rows"]]
        require(
            sorted(lines) == [tag + "-offline", tag + "-resumed", tag + "-start"]
            and fact("installation")
            and fact("offset")["bytes"] > 0,
            "Vector replay or lost line",
        )


def validate_guide(root, tag, arch, profile="server-direct", *, service_name=None):
    guide = load(root / "facts" / (tag + "-guide.json"))
    require(
        guide["platform"] == "linux_" + arch
        and guide["service"]["name"] == (service_name or tag)
        and guide["intakeProfileId"] == profile
        and guide["hashes"],
        "Missing copied template or wrong destination",
    )
    require(
        all(re.fullmatch("[0-9a-f]{64}", value) for value in guide["hashes"].values()), "Unverified clipboard"
    )
    require((root / "screens" / (tag + "-guide.png")).stat().st_size > 0, "Missing wizard evidence")
    return guide


def check_guide_package(route, guide, build):
    archive = guide["steps"]["archive"]
    if route.path == HYBRID:
        require(
            archive in build["archives"]
            and archive.endswith("-bin-" + guide["platform"] + ".tar.gz")
            and archive.startswith("apache-hertzbeat-collector-"),
            "Guide package differs from this native distribution",
        )
    else:
        require(archive is None, "External tools must not direct users to Hybrid binaries")


def validate_instructions(root, tag, guide, route, case, build):
    check_guide_package(route, guide, build)
    guidance.steps(route, guide, case)
    expected = ["parameters", "destination", "mobile", "mobile-check", "help"]
    if case == "spring-script-http":
        expected.extend(["script-390", "script-1440"])
    if guide["steps"]["credential"] == "confirmed":
        expected.append("confirm")
    for name in expected:
        require((root / "screens" / f"{tag}-{name}.png").stat().st_size > 0, "Missing wizard step " + name)


def validate_operation(root, case, tag, arch, build):
    def screen(key):
        require((root / "screens" / f"{tag}-{key}.png").stat().st_size > 0, "Incomplete browser operations")

    def read(key):
        return load(root / "facts" / f"{tag}-{key}.json")

    for name in operations.SCREENS[case].split():
        screen(name)
    if case not in operations.MANAGED:
        operations.settings(case, tag, read)
        return
    guide = validate_guide(root, tag, arch)
    children = validate_process((root / "facts").glob(tag + "-process-*.json"), arch, build, guide)
    service = guide["service"]
    validate_instructions(
        root, tag, guide, CASES["file" if case == "managed-config" else "otlp"], case, build
    )
    if case == "managed-config":
        require(guide["recipe"] == "hertzbeat_file_logs", "Wrong file guide")
        data = operations.managed(tag, read, children)
        for signal in ("logs", "metrics"):
            validate_rows(data[signal]["rows"], service, data["time"], signal)
        validate_readback(root, root / "facts" / (tag + "-updated-logs-explore.json"), guide)
        require(
            read("updated-logs-explore")["sample"]["marker"] == tag + "-revision-3", "Missing earlier revision"
        )
        return
    require(guide["recipe"] == "hertzbeat_hybrid_collector", "Wrong managed guide")
    if case == "collector-state":
        operations.collector(tag, read, children)
        return
    batch = read("scoped-orders")
    primary = operations.order_rows(batch, read, service, children)
    receipt = read("orders-receipt")
    request = receipt["context"]
    operations.same(
        request,
        service=service,
        recipeId=guide["recipe"],
        intakeProfileId=guide["intakeProfileId"],
        platform=guide["platform"],
        environment="vm",
    )
    window = {"start": request["startedAt"], "end": min(request["windowEndAt"], receipt["detectedAt"])}
    require(0 <= window["end"] - window["start"] <= 120_000, "Invalid receipt")
    for signal in SIGNALS.values():
        result = read("orders-" + signal)
        stamps = validate_rows(result["rows"], service, window, signal)
        outcome = receipt["signals"][signal]
        require(
            window == result["time"]
            and outcome["status"] == "received"
            and outcome["lastReceivedAt"] in stamps,
            "Unrelated order receipt",
        )
    if case == "service-map":
        pages = read("callers")
        calls = pages["calls"]
        caller_scope = {**service, "environment": "pages-" + tag}
        operations.same(
            calls,
            go=batch["go"],
            checkout=tag,
            namespace=batch["namespace"],
            primary=caller_scope["environment"],
        )
        require(
            pages["input"] == caller_scope
            and "FROM hertzbeat_otlp_traces " in pages["sql"]
            and re.fullmatch("[a-f0-9]{64}", calls["digests"]["traces"])
            and 0 < calls["end"] - calls["start"] <= 120_000,
            "Wrong caller batch",
        )
        validate_rows(pages["rows"], caller_scope, calls, "traces")
        by_id = {row["trace_id"]: row for row in pages["rows"]}
        require(len(by_id) == len(pages["rows"]) == 26, "Missing server spans")
        check_caller_parent(calls, by_id, pages["outside"])
        for record in calls["records"]:
            operations.same(
                record,
                environment=calls["primary"],
                service=tag,
                serviceNamespace=batch["namespace"],
                httpStatus=200,
            )
            row = by_id[record["traceId"]]
            operations.same(row, span_id=record["spanId"], span_name="POST /checkout")
            attributes = row["span_attributes"]
            require(
                attributes["demo.order.id"] == record["orderId"]
                and attributes["http.response.status_code"] == 200,
                "Wrong caller order",
            )
        operations.edge_pages(calls, read)
    operations.scope(case, batch, primary, read, screen)


ALL_SIGNALS = tuple(SIGNALS.values())


def check_empty(read, service, phase, signals=ALL_SIGNALS):
    window = None
    for signal in signals:
        row = read(f"{phase}-{signal}-sql")
        require(
            row["rows"] == []
            and row["empty"] is True
            and row["sample"]["signal"] == signal
            and row["service"] == service
            and service["name"] in row["sql"]
            and row["sql"].startswith("SELECT "),
            "Unproven absence in the requested scope",
        )
        window = window or row["range"]
        require(
            row["range"] == window and 0 < window["end"] - window["start"] <= 120_000, "Wrong negative window"
        )
    return window


def check_sender(read, phase, wire, signals=ALL_SIGNALS):
    batch = read("send-" + phase)
    port = 4317 if wire == "grpc" else 4318
    require(
        batch["wire"] == wire
        and batch["endpoint"] == f"127.0.0.1:{port}"
        and sorted(s["signal"] for s in batch["sent"]) == sorted(signals)
        and all(re.fullmatch(r"[0-9a-f]{64}", s["sha256"]) for s in batch["sent"]),
        "Missing OTLP delivery attempt",
    )
    return batch


def check_polling_handoff(partial, refreshed, trace):
    require(
        partial["context"] == refreshed["context"]
        and trace["range"]["start"] == partial["context"]["startedAt"]
        and partial["detectedAt"]
        <= trace["beforeClickEnd"]
        < trace["range"]["end"]
        == refreshed["detectedAt"]
        and refreshed["signals"]["metrics"]["status"] == "waiting",
        "Missing live refresh between trace link lookup and navigation",
    )


def check_idle_clock(clock, start, skew):
    # Allow for sampling the browser and the runner in separate processes only.
    require(
        all(abs(clock[key] - skew) < 1000 for key in ("skewMs", "pollSkewMs")),
        "Missing five-minute browser clock skew",
    )
    require(
        clock["sentStartedAt"] is False
        and 0 < start == clock["detectedAt"] == clock["pollRequestStartedAt"] == clock["pollStartedAt"]
        and clock["deadlineAt"] == clock["pollDeadlineAt"] == start + 120_000
        and start < clock["pollDetectedAt"] < clock["deadlineAt"],
        "A new check or its poll lost the server window",
    )


def check_negative(case, service, read):
    if case == "idle":
        idle = read("waiting")
        edited = read("edit")
        offline = read("offline")
        check_idle_clock(idle["fast"], idle["startedAt"], 300_000)
        check_idle_clock(idle["slow"], idle["restartedAt"], -300_000)
        require(
            offline["startedAt"] == offline["retriedAt"] == idle["startedAt"]
            and offline["links"] == 0
            and offline["service"] == service,
            "A failed check showed a receipt or moved the window",
        )
        require(
            edited["service"] == service and edited["current"] > edited["previous"] == idle["restartedAt"],
            "Editing the guide reused a previous receipt",
        )
        require(
            idle["polls"] >= 2
            and idle["deadline"] == idle["startedAt"] + 120_000
            and idle["decision"] == "manual_retry"
            and idle["deadline"] <= idle["expiredAt"] < idle["restartedAt"]
            and all(idle[k]["logs"]["status"] == "waiting" for k in ("before", "after")),
            "No complete idle window",
        )
        return
    if case in ("revoked", "unreachable"):
        rejection = read(case)
        context = rejection["context"]
        require(
            rejection["upstreamRefused"]
            and context["service"] == service
            and all(rejection["signals"][s]["status"] == "waiting" for s in ALL_SIGNALS),
            "Missing upstream rejection",
        )
        window = check_empty(read, service, case)
        require(window["start"] == context["startedAt"], "Rejection outside the detection window")
        for wire in ("http", "grpc"):
            batch = check_sender(read, "rejected_" + wire, wire)
            require(window["start"] <= batch["time"] <= window["end"], "No attempt in the rejection window")
        return
    require(case == "mismatch", "Unexpected receipt control")
    window = check_empty(read, service, "wrong")
    for i, field in enumerate(("name", "namespace", "environment", "serviceInstanceId", "time")):
        batch = check_sender(read, f"wrong{i}", "http" if i % 2 == 0 else "grpc")
        require(batch["control"] == field, "Incorrect negative control")
        expected = service.copy()
        if field == "time":
            require(batch["time"] < window["start"], "Expected a stale sample")
        else:
            expected[field] += "-other"
        for signal in ALL_SIGNALS:
            other = read(f"counterexample-{i}-{signal}")
            rows = other["rows"]
            require(
                other["identity"] == expected
                and rows
                and other["sample"]["signal"] == signal
                and expected["name"] in other["sql"],
                "Missing out-of-scope control",
            )
            validate_rows(rows, expected, other["range"], signal)
            if signal == "metrics":
                require(
                    batch["metric"] in other["sql"] and batch["value"] in [r["greptime_value"] for r in rows],
                    "Missing counterexample metric",
                )
            else:
                require(batch["traceId"] in [r["trace_id"] for r in rows], "Unrelated counterexample")
    check_sender(read, "partial", "http", ("logs", "traces"))
    check_sender(read, "completion", "grpc", ("metrics",))
    missing = check_empty(read, service, "missing", ["metrics"])
    partial, complete = read("partial-receipt"), read("complete-receipt")
    check_polling_handoff(partial, read("partial-refreshed-traces-receipt"), read("partial-traces-explore"))
    require(
        partial["signals"]["metrics"]["status"] == "waiting"
        and missing["start"] == partial["context"]["startedAt"] == complete["context"]["startedAt"]
        and all(complete["signals"][s]["status"] == "received" for s in ALL_SIGNALS),
        "Partial receipt incorrectly counted as complete",
    )


def check_file(case, tag, service, read):
    check_empty(read, service, "idle", ["logs"])
    data = read("file-positions" if case == "file" else "permission")
    if case == "file":
        expected = [tag + "-" + name for name in ("initial", "offline", "resumed")]
        require(
            type(data.get("initialSize")) is int and data["initialSize"] == 0
            and data.get("sampleBytes") == len((expected[0] + "\n").encode()),
            "Expected a fresh empty sample followed by exactly one short first line",
        )
    else:
        expected = [tag + "-readable"]
        require(
            data["mode"] == "0200"
            and data.get("directoryMode") == "0500" and data.get("sampleExists") is False
            and data["reason"] == "EACCES"
            and data["denied"] == tag + "-no-read"
            and data["control"] == expected[0],
            "Missing explicit permission failure",
        )
    rows = data["rows"]
    require(
        service["name"] in data["sql"] and sorted(row["body"] for row in rows) == sorted(expected),
        "Unexpected file replay, skipped line or denied read",
    )
    window = data["range"]
    require(
        window["start"] == read("received-receipt")["context"]["startedAt"]
        and window["end"] >= read("resumed-receipt" if case == "file" else "received-receipt")["detectedAt"],
        "File query excludes part of the detection window",
    )
    validate_rows(rows, service, window, "logs")


def check_file_merge(root, tag, guide, arch, build, children):
    base = "merged-" + tag
    facts = root / "facts"
    form = load(facts / (base + "-guide.json"))
    process = load(facts / (base + "-process-1.json"))
    config = file_merge.provenance(tag, guide, form, process)
    restarted = validate_process(facts.glob(base + "-process-*.json"), arch, build, config)
    require(len(restarted) == 1 and all(restarted[0][0] != j and restarted[0][1] != g for j, g in children),
            "Missing a new packaged Java and Go process after merge")
    for view in ("fields", "guide"):
        require((root / "screens" / (base + "-" + view + ".png")).stat().st_size > 0, "Missing file merge screenshot")
    validate_readback(root, facts / (base + "-received-logs-explore.json"), form)
    start = load(facts / (tag + "-received-receipt.json"))["context"]["startedAt"]
    received = load(facts / (base + "-received-receipt.json"))["detectedAt"]
    positions = load(facts / (base + "-positions.json"))
    file_merge.check_positions(tag, positions, start, received)
    for name, service in (("before", guide["service"]), ("after", form["service"])):
        data = positions[name]
        require(service["name"] in data["sql"], "Missing service in merged file query")
        validate_rows(data["rows"], service, data["range"], "logs")


def check_hybrid_merge(root, tag, guide, arch, build, case):
    before = "hb-existing-" + tag
    after = "hb-merge-" + before
    facts = root / "facts"
    base = validate_guide(root, before, arch)
    form = validate_guide(root, after, arch, service_name=before + "-more")
    existing = {**guide["service"], "name": before}
    if case == "otlp":
        existing.update(namespace="existing", environment="before")
    if case in {"otlp", "prometheus"}:
        existing["serviceInstanceId"] = "prior-" + before
    require(
        base["service"] == existing
        and base["downloads"]["configure_source"] == base["hashes"]["configure_source"]
        and (root / "screens" / (after + "-fields.png")).stat().st_size > 0,
        "Missing existing file guide, original scope or merge form",
    )
    original = load(facts / (before + "-process-1.json"))
    previous = validate_process(facts.glob(before + "-process-*.json"), arch, build, base)
    validate_readback(root, facts / (before + "-received-logs-explore.json"), base)
    process = load(facts / (after + "-process-1.json"))
    config = file_merge.provenance(before, base, form, process, guide["recipe"], guide["service"])
    current = validate_process(facts.glob(after + "-process-*.json"), arch, build, config)
    require(
        len(previous) == len(current) == 1
        and previous[0][0] != current[0][0] and previous[0][1] != current[0][1]
        and original["preflight_result"] == "OK" and original["tag"] == process["tag"] == before
        and all(original[k] == process[k] for k in ("launcher_sha256", "jvm_sha256", "defaults")),
        "Expected a restart of the same existing collector installation",
    )

    def read(name):
        return load(facts / f"{after}-{name}.json")

    matches = {validate_readback(root, f, form) for f in facts.glob(after + "-*-explore.json")}
    if case == "otlp":
        guidance.probes(form, case, after, matches, read)
    elif case == "host":
        check_host_metrics(read, ("added",))
    elif case == "prometheus":
        sample = read("received-metrics-explore")["sample"]
        scrape = read("scrape")
        hit = scrape["hit"]
        receipt = read("received-receipt")
        require(
            sample["metric"] == scrape["metric"] == "release_" + tag.replace("-", "_") + "_orders"
            and sample["value"] == hit["value"] == 6907 and hit["path"] == "/metrics"
            and receipt["context"]["startedAt"] <= hit["at"] <= receipt["detectedAt"],
            "Missing new business gauge on the merged Prometheus target",
        )
    elif case == "nginx":
        rows = read("received-logs-sql")["rows"]
        require(
            len(rows) == 1 and rows[0]["body"] == read("request")["next"]
            and f'"GET /{before}-more-access HTTP/1.1" 204 ' in rows[0]["body"],
            "Missing the new NGINX request or another log was replayed",
        )
    require(matches, "No Explore evidence for the new receiver")
    initial = load(facts / (before + "-received-receipt.json"))
    receipts = [load(facts / (phase + "-receipt.json")) for _, phase in matches]
    retained = load(facts / (before + "-retained.json"))
    require(
        retained["range"]["start"] == initial["context"]["startedAt"]
        and all(initial["detectedAt"] < r["context"]["startedAt"] <= r["detectedAt"] <= retained["range"]["end"]
                for r in receipts)
        and before in retained["sql"]
        and sorted(row["body"] for row in retained["rows"]) == [before + "-" + x for x in ("initial", "offline", "online")],
        "The original stream was replayed, interrupted or queried in a different window",
    )
    validate_rows(retained["rows"], base["service"], retained["range"], "logs")


def check_host_metrics(read, phases=("initial", "resumed")):
    previous = None
    for phase in phases:
        cpu = read(phase + "-metrics-explore")
        memory = read(phase + "-memory-metrics-explore")
        window = cpu["range"]
        require(window == memory["range"], "CPU and memory from different checks")
        require(previous is None or previous < window["start"], "Missing new host check after restart")
        previous = window["end"]
        for evidence, metric in ((cpu, "system_cpu_logical_count"), (memory, "system_memory_usage_bytes")):
            sample = evidence["sample"]
            require(
                "query" not in parse_qs(urlparse(evidence["href"]).query, keep_blank_values=True)
                and sample["metric"] == metric
                and type(sample.get("value")) is int
                and sample["value"] > 0,
                "Missing host sample selected from the metric catalog",
            )


def check_scrapes(read):
    for phase, up in (("unreachable", 0), ("empty", 1)):
        data = read(phase)
        rows = data["rows"]
        require(
            data["signals"]["metrics"]["status"] == "waiting"
            and all(r["table_name"] == "up" or r["table_name"].startswith("scrape_") for r in rows)
            and next((r["greptime_value"] for r in rows if r["table_name"] == "up"), None) == up,
            "Scraper health cannot substitute for a business metric",
        )
    scrapes = read("scrapes")
    requests, metric = scrapes["requests"], scrapes["metric"]
    require(
        len(requests) >= 4 and any("value" not in r for r in requests), "Missing unsuccessful scrape controls"
    )
    samples = [read(f"{phase}-metrics-sql")["sample"] for phase in ("business", "restarted")]
    require(
        all(
            s["metric"] == metric
            and any(r["path"] == "/metrics" and r.get("value") == s["value"] for r in requests)
            for s in samples
        )
        and samples[0]["value"] != samples[1]["value"],
        "Same scrape reused after restart",
    )


def check_boundaries(arch, evidence):
    host = [r for r in ROUTES if r.amd64_preview]
    expected = {(r.recipe, "linux_" + cpu): r.statuses(cpu, "vm") for r in host for cpu in TARGETS}
    configs = evidence["configurations"]
    require(
        evidence["native"] == "linux_" + arch and len(configs) == len(expected)
        and {(r["id"], r["platform"]): r["signals"] for r in configs} == expected,
        "Incorrect host preview signals",
    )
    invalid = {(r.recipe, "linux_riscv64", "vm") for r in host}
    invalid.update(("powershell", "linux_" + cpu, "vm") for cpu in TARGETS)
    invalid.update((r.recipe, "linux_" + cpu, env) for r in host for cpu in TARGETS
                   for env in ("docker", "kubernetes"))
    invalid.update((r.recipe, p, "vm") for r in ROUTES if r.path == HYBRID and not r.host_only
                   for p in ("windows_amd64", "macos_arm64", "macos_amd64", "any"))
    expected = {(*key, action) for key in invalid for action in ("render", "detect")}
    rejections = evidence["outcomes"]
    require(
        len(rejections) == len(expected)
        and {(r["id"], r["platform"], r["environment"], r["action"]) for r in rejections} == expected
        and all(r["code"] == 1 and r["error"] == "instrumentation_v2_selection_invalid" for r in rejections),
        "Missing invalid selection",
    )


def check_routes(width, evidence):
    sources = {route.source for route in ROUTES}
    rows = evidence["checks"]
    require(evidence["width"] == width and len(rows) == len(sources)
            and {row["id"] for row in rows} == sources, "Missing or duplicate route")
    collectors = {HYBRID: "HertzBeat Hybrid Collector", CONTRIB: "OpenTelemetry Collector Contrib"}
    for row in rows:
        routes = [r for r in ROUTES if r.source == row["id"]]
        signals = {name for key, name in SIGNALS.items() if any(key in r.signals.upper() for r in routes)}
        process = collectors.get(routes[0].path)
        path = row["path"].split(" → ")
        require(path[0] and path[1:-1] == ([process] if process else [])
                and path[-1] == "OTLP destination (HertzBeat by default)"
                and len(row["signals"]) == len(signals) and set(row["signals"]) == signals,
                "Wrong receiver or signal")
        box = row["bounds"]
        require(box and 0 < box["width"] <= width - box["x"] and 0 < box["height"] <= 940 - box["y"]
                and min(box["x"], box["y"]) >= 0, "Route hint is outside the viewport")


def check_probe_previews(root, tag, arch, rows):
    require(len(rows) == 2, "Missing container probe preview")
    for environment, row in zip(("docker", "kubernetes"), rows):
        name = f"{tag}-probe-{environment}"
        require(
            row["environment"] == environment and row["service"] == name and row["platform"] == "linux_" + arch
            and row["id"] == "go" and row["recipe"] == "go_ebpf_preview"
            and row["kernelAttachment"] == "not-tested"
            and row["signals"] == {"traces": "preview", "metrics": "unsupported", "logs": "unsupported"}
            and {"install_preview_install_command", "configure_exporter", "start_preview_start_command"}
            <= row["hashes"].keys() and all(re.fullmatch(r"[a-f0-9]{64}", value) for value in row["hashes"].values())
            and all((root / "screens" / f"{name}-{view}.png").is_file() for view in ("parameters", "guide")),
            "Wrong container probe preview",
        )


def check_templates(root, tag, arch, rows):
    """Check the rendered VM catalog without granting sender coverage to any platform."""
    routes = {r.recipe: r for r in ROUTES}
    require(len(rows) == len(routes) and {row["recipe"] for row in rows} == set(routes), "Incomplete catalog")
    for index, row in enumerate(rows):
        route = routes[row["recipe"]]
        service = f"{tag}-template-{index}"
        require(
            row["service"] == service and row["id"] == route.source and row["platform"] == "linux_" + arch
            and row["signals"] == route.statuses(arch, "vm"),
            "Wrong template scope",
        )
        hashes = row["hashes"]
        require(
            hashes and hashes.keys() == row["phases"].keys() and row["stages"] and row["stages"][-1] == "send"
            and all(re.fullmatch(r"[0-9a-f]{64}", digest) for digest in hashes.values())
            and row["downloads"].items() <= hashes.items(),
            "No matching template copy or download",
        )
        for screen in ("parameters", "guide"):
            require((root / "screens" / f"{service}-{screen}.png").is_file(), "Missing template screen")
    for screen in ("docker", "kubernetes", "single-file"):
        require((root / "screens" / f"{tag}-{screen}.png").is_file(), "Missing conditional guide")


def check_launches(root, case, tag, arch):
    """A UI guide cannot substitute for a runtime, architecture or signal result."""
    proof = load(root / "facts" / f"{tag}-branches.json")
    expected = [(recipe, mode) for recipe, modes in LAUNCHES[case].items() for mode in modes]
    require([(row["recipe"], row["mode"]) for row in proof] == expected, "Missing launch branch")
    recipes = {r.recipe: r for r in ROUTES}
    for index, row in enumerate(proof):
        recipe = recipes[row["recipe"]]
        mode = row["mode"]
        env = "docker" if mode in ("compose", "docker") else "kubernetes" if mode == "kubernetes" else "vm"
        service = f"{tag}-branch-{index}"
        require(
            row["name"] == service
            and row["environment"] == env
            and row["platform"] == "linux_" + arch
            and row["signals"] == recipe.statuses(arch, env)
            and row["launch"]["mode"] == mode
            and row["checks"] == ["form", "render", "clipboard", "diagnosis", "empty-window"],
            "Inconsistent launch evidence",
        )
        guidance.launch_steps(row)
        if mode in unit_files.MODES:
            unit_files.check_proof(row, load(root / "facts" / f"{service}-unit.json"), arch)
        for view in ("parameters", "instructions"):
            require((root / "screens" / f"{service}-{view}.png").stat().st_size > 0, "Missing launch view")


def validate_round(root, case, tag, arch, build):
    if case in LAUNCHES:
        return check_launches(root, case, tag, arch)
    if case in operations.SCREENS:
        return validate_operation(root, case, tag, arch, build)
    proof = root / "facts"
    if case.startswith("directory-"):
        width = int(case.split("-")[-1])
        require(
            all((root / "screens" / f"{tag}-{view}.png").is_file() for view in ("directory", "syslog-route"))
            and load(proof / (tag + "-sources.json"))["width"] == width,
            "Missing directory",
        )
        check_routes(width, load(proof / (tag + "-routes.json")))
        if case == "directory-1440":
            check_templates(root, tag, arch, load(proof / (tag + "-templates.json")))
            check_probe_previews(root, tag, arch, load(proof / (tag + "-probe-deployments.json")))
        return
    if case == "unsupported":
        evidence = load(proof / (tag + "-rejections.json"))
        check_boundaries(arch, evidence)
        return
    external = case == "swift-external"
    guide = validate_guide(root, tag, arch, "external-none" if external else "server-direct")
    route = CASES.get(case)
    if external:
        blocked = load(proof / (tag + "-noauth-blocked.json"))
        denied = blocked["checked"]
        require(
            blocked["platform"] == "linux_" + arch and blocked["profile"] == guide["intakeProfileId"]
            and (root / "screens" / (tag + "-noauth-blocked.png")).stat().st_size > 0
            and len(denied) == 3 * len(file_merge.EXTRA)
            and {(d["recipeId"], d["mode"], d["rejected"]) for d in denied}
            == {(recipe, mode, "instrumentation_v2_intake_profile_unavailable")
                for recipe in file_merge.EXTRA for mode in ("fresh", "merge", "detect")},
            "An anonymous OTLP intake must be rejected by every managed Hybrid guide and detection request",
        )
        egress = validate_guide(root, tag + "-egress", arch)
        require(
            egress["recipe"] == "opentelemetry_collector"
            and {"configure_source", "start_collector"} <= egress["hashes"].keys(),
            "Wrong outbound guide",
        )
        validate_instructions(root, tag + "-egress", egress, CASES["contrib-http"], "contrib-http", build)
        check_contrib_install(egress, load(proof / (tag + "-egress-installation.json")), arch)
        validate_relay(proof, tag + "-egress", arch)
        guidance.configuration(egress, load(proof / (tag + "-egress-contrib.json")))
    if case in ("swift", "swift-external"):
        client = load(proof / (tag + "-runtime.json"))
        pin = load(Path(__file__).with_name("examples.json"))["swift"]["anonymous" if external else "example"]
        require(
            client["anonymous"] is external and client["code"] == guide["hashes"]["sdk_example"] == pin,
            "Swift example does not match the selected profile",
        )

    def read(name):
        return load(proof / f"{tag}-{name}.json")

    if not route:
        template = CASES["file" if case == "idle" else "otlp"]
        require(guide["recipe"] == template.recipe, "Wrong negative control")
        validate_instructions(root, tag, guide, template, case, build)
        topics = {"idle": ["expired", "offline"], "mismatch": ["wrong", "missing"]}.get(case, [case])
        for topic in topics:
            require(
                (root / "screens" / f"{tag}-{topic}-help.png").stat().st_size > 0, "Missing recovery help"
            )
        check_negative(case, guide["service"], read)
        if case != "idle":
            validate_process(proof.glob(tag + "-process-*.json"), arch, build, guide)
        phases = {
            "mismatch": {"partial": ("logs", "traces"), "complete": ("metrics",)},
            "revoked": {"valid": ALL_SIGNALS},
        }
        for phase, signals in phases.get(case, {}).items():
            for signal in signals:
                validate_readback(root, proof / f"{tag}-{phase}-{signal}-explore.json", guide)
        return
    require(route.recipe == guide["recipe"] and route.has_sender_job(arch), "Wrong guide")
    require(guide.get("signals") == route.statuses(arch, "vm"), "Unexpected guide signal levels")
    project = case in sdk_project_proof.CASES
    matches = {
        validate_readback(root, f, guide)
        for f in proof.glob(tag + "-*-explore.json")
        if not (project and f.name.startswith(tag + "-project-"))
    }
    expected = {SIGNALS[k] for k in route.rendered(arch, "vm").upper()}
    require(expected == {signal for signal, _ in matches}, "Missing promised signal")
    if project:
        require(matches == {(s, tag + "-received") for s in expected}, "Wrong SDK example phase")
    if route.guide_key:
        validate_instructions(root, tag, guide, route, case, build)
    if route.path in {DIRECT, VIA_COLLECTOR}:
        guidance.application(guide, read("runtime"), read("received-receipt")["context"], case)
    if case in guidance.EXISTING_APPS:
        direct = {(signal, tag + "-direct") for signal in expected}
        require(direct <= matches, "Missing existing application signal readbacks")
        guidance.existing_app(case, guide, read("runtime"), read("direct-runtime"), read("received-receipt"),
                              read("direct-receipt")["context"], read("direct-guide"))
        validate_client(proof, tag, case, arch, route, direct, "direct-runtime")
        for screen in ("direct-parameters", "direct-guide"):
            require((root / "screens" / f"{tag}-{screen}.png").stat().st_size > 0, "Missing existing application view")
        matches -= direct
        if case in guidance.RESTART_CASES:
            require(read("direct-runtime")["versions"] == read("restart-runtime")["versions"],
                    "Application or installed dependencies changed on restart")
            require(read("direct-receipt")["detectedAt"] < read("restart-receipt")["context"]["startedAt"]
                    and read("direct-runtime")["traceId"] != read("restart-runtime")["traceId"],
                    "Saved script must start a fresh order after the existing application")
        else:
            require(matches == {(signal, tag + "-received") for signal in expected}, "Wrong application phases")
    if case in guidance.RESTART_CASES:
        received = {(signal, tag + "-received") for signal in expected}
        restarted = {(signal, tag + "-restart") for signal in expected}
        require(matches == received | restarted, "Both application launches must have complete signal readbacks")
        require(read("received-traces-explore")["sample"]["traceId"] != read("restart-traces-explore")["sample"]["traceId"],
                "Both launches reused a trace")
        guidance.restart(guide, read("runtime"), read("restart-runtime"), read("received-receipt"),
                         read("restart-receipt")["context"], read("launcher"))
        require((root / "screens" / (tag + "-launcher.png")).stat().st_size > 0, "Missing launcher view")
        validate_client(proof, tag, case, arch, route, restarted, "restart-runtime")
        matches = received
    if route.path == CONTRIB:
        check_contrib_install(guide, read("installation"), arch)
        guidance.configuration(guide, read("contrib"))
        if route.source in ("fluentd", "fluent_bit"):
            guidance.configuration(guide, read("sender"), "configure_sender")
        if route.source == "logstash":
            guidance.configuration(guide, read("jvm"), "configure_logstash")
    if case == "vector":
        for key in ("vector1", "vector2"):
            guidance.configuration(guide, read(key))
    if case in {"otlp", "contrib-http", "contrib-grpc"}:
        guidance.probes(guide, case, tag, matches, read)
    if case in {"contrib-http", "contrib-grpc"}:
        wire = case.split("-")[-1]
        collector_merge.check_upstream(guide["service"], check_sender(read, wire, wire))
        require((root / "screens" / f"{tag}-upstream-{wire}.png").stat().st_size > 0, "Missing sender scope")
    validate_client(proof, tag, case, arch, route, matches)
    if route.recipe in collector_merge.SENDERS:
        collector_merge.validate(root, tag, guide, arch, case, readback=validate_readback,
                                 check_sender=check_sender, check_install=check_contrib_install)
    if project:
        sdk_project_proof.validate(
            root, case, tag, arch, route,
            guide_reader=validate_guide, readback=validate_readback, check_versions=check_versions,
        )
    if route.path == HYBRID:
        children = validate_process(proof.glob(tag + "-process-*.json"), arch, build, guide)
        if case in {"host", "otlp", "prometheus", "nginx"}:
            check_hybrid_merge(root, tag, guide, arch, build, case)
        if case == "nginx":
            check_empty(read, guide["service"], "idle", ("logs",))
        if case in ("permission", "file"):
            check_file(case, tag, guide["service"], read)
            status = "OK (read only)" if case == "permission" else "OK"
            require(read("process-1").get("preflight_result") == status, "Unexpected collector preflight")
            if case == "permission":
                require((root / "screens" / f"{tag}-read-only.png").stat().st_size > 0, "Missing application log mode")
            else:
                check_file_merge(root, tag, guide, arch, build, children)
        if case == "host":
            check_host_metrics(read)
        if case == "prometheus":
            check_scrapes(read)
        if case == "prometheus-sample":
            source = read("sample-target")
            sample = read("received-metrics-explore")["sample"]
            require(
                source["requests"] is True
                and source["portReleased"] is True
                and source["rebound"] == {"address": "127.0.0.1", "port": 19512, "family": "IPv4"}
                and source["sha256"] == guide["hashes"]["start_demo_target"]
                and sample["metric"] == "hertzbeat_sample_queue_depth"
                and sample["value"] == 42,
                "Missing the wizard's local exporter or sample value",
            )
        if case == "otlp":
            check_empty(read, guide["service"], "idle")
            require(
                len(children) == 3 and children[0][0] == children[1][0] != children[2][0],
                "Recovery not proven",
            )
            for phase, wire in (("before", "http"), ("recovered", "grpc"), ("restarted", "http")):
                check_sender(read, phase, wire)
                require(all((s, tag + "-" + phase) in matches for s in expected), "Missing recovery signal")
        if case in ("file", "host", "prometheus"):
            require(len({p for p, _ in children}) >= 2, "No package restart")
            require(
                all(sum(s == signal for s, _ in matches) >= 2 for signal in expected),
                "Missing readback after restart",
            )
    elif list(proof.glob(tag + "-process-*.json")):
        raise ValueError("External source attributed to the managed runtime")


def score(root, arch, group, build):
    expected = groups(arch)[group]
    cases = {c: "missing" for c in expected}
    if not (root / "results.json").exists():
        return cases
    records = load(root / "results.json")
    summary = load(root / "summary.json") if (root / "summary.json").is_file() else {}
    rows = {}
    tags = {}
    for path in (root / "facts").glob("hb-????????-???.json"):
        obj = load(path)
        key = (obj["caseId"], obj["round"])
        require(path.stem == obj["tag"] and key not in tags, "Duplicate or mislabeled browser identity")
        tags[key] = path.stem
    for row in records:
        key = (row["caseId"], row["round"])
        require(
            key not in rows and key[0] in cases and key[1] in range(1, ROUNDS + 1),
            "Unexpected retry, round or case",
        )
        rows[key] = row
    for case in expected:
        for index in range(1, ROUNDS + 1):
            key = (case, index)
            if key not in rows:
                break
            row = rows[key]
            if row["result"] != "passed":
                cases[case] = row["result"]
                break
            try:
                require(
                    not row["retry"]
                    and row["actions"]
                    and all(s["checks"] > 0 and s["passed"] for s in row["actions"]),
                    "Unasserted action",
                )
                validate_round(root, case, tags[key], arch, build)
            except BAD as e:
                print("Incomplete records", case, index, type(e).__name__, e.__traceback__.tb_lineno)
                cases[case] = "incomplete"
                break
        else:
            cases[case] = "passed"
    if (
        summary.get("arch") != arch
        or not summary.get("passed")
        or summary.get("expected") != ROUNDS * len(expected)
        or summary.get("finished") != len(records)
        or summary.get("invalid") != []
    ) and set(cases.values()) == {"passed"}:
        raise ValueError("Missing, partial or inconsistent browser summary")
    return cases


def export(root, proof, work):
    # No private service logs, cookie jars, Playwright traces, raw requests or unsanitized failure text.
    private = [(work / name).read_bytes() for name in ("administrator", "metadata") if (work / name).is_file()]
    for pattern in ("results.json", "summary.json", "facts/*.json", "screens/*.png"):
        for src in root.glob(pattern):
            require(not src.is_symlink() and SAFE.fullmatch(src.name), "Unsafe artifact")
            if src.suffix == ".json":
                value = src.read_bytes()
                require(
                    not SECRET.search(value) and not any(p in value for p in private),
                    "Refusing sensitive output",
                )
            else:
                require(src.read_bytes()[:8] == b"\x89PNG\r\n\x1a\n", "Invalid screenshot")
            dest = proof / "browser" / src.relative_to(root)
            dest.parent.mkdir(exist_ok=True, parents=True)
            shutil.copyfile(src, dest)


def check_build(build, arch, commit):
    policy(build)
    fresh = build["fresh"]
    require(
        build["sha"] == commit == fresh["revision"] and build["arch"] == arch,
        "Build and executable must match the checkout",
    )
    require([build["machine"], build["runner"]] == list(TARGETS[arch][:2]), "Different native runner")
    require(
        build["source"] == source() and build["tools"] == assets.expected(arch, "build"),
        "Different release inputs",
    )
    require(
        fresh["goVersion"] == GO
        and fresh["modules"] == {k: "v" + v for k, v in DEPS.items()}
        and fresh["version"] == "hertzbeat-otel-runtime version " + build["source"]["runtime"],
        "Different executable",
    )
    require(
        build["inputs"]["runtime"] == fresh["sha256"]
        and all(
            re.fullmatch("[0-9a-f]{64}", build["inputs"][name])
            for name in ("edge.tar.gz", "manager.tar.gz", "runtime")
        ),
        "Missing or different input archive",
    )


def check_first_run(results, arch):
    expected = {scope: {"status": "passed", "platform": "linux_" + arch} for scope in FIRST_RUN_SCOPES}
    require(results == expected, "Missing first-run endpoint, native platform or service scope evidence")


def check_installation(folder, build, group):
    require(
        load(folder / "downloads.json") == assets.expected(build["arch"], group), "Missing or different tool"
    )
    ident = load(folder / "source.json")
    require(
        all(ident[key] == build[key] for key in ("sha", "source", "required", "arch", "runner", "machine")),
        "Different source checkout",
    )
    service = load(folder / "services.json")
    require(
        service["greptime"] == GREPTIME
        and service["index"] == build["index"]
        and service["greptimeSHA256"] == executable("greptime", build["arch"])
        and service["managerJavaSHA256"] == executable("jre", build["arch"]),
        "Different database, Java executable or web build",
    )
    if group == "external":
        check_first_run(load(folder / "first-run.json"), build["arch"])
    require(not catalog_gaps(service), "Unaccounted catalog")
    require(load(folder / "inventory.json") == browser_cases(), "Lost browser coverage")


def failure_report(work, stages):
    """Emit only fixed error classes and typed locations. Never copy raw stdout or private service logs."""
    folder = work / "proof"
    folder.mkdir(parents=True, exist_ok=True)
    allowed = {"lock", "package", "inputs", "prepare", "run", "verify"}
    lines = []
    for field in stages:
        name, status = field.split("=", 1)
        require(
            name in allowed and status in ("success", "failure", "cancelled", "skipped", ""), "Invalid phase"
        )
        lines.append(name + " " + (status or "missing"))
    if (folder / "source.json").is_file():
        ident = load(folder / "source.json")
        for key in ("go", "core", "contrib"):
            actual = ident["source"].get(key, "")
            if actual != ident["required"][key] and re.fullmatch(r"[0-9.]+", actual):
                lines.append(key + " " + actual + " differs from release lock")
    report = folder / "browser/results.json"
    if report.is_file():
        for item in load(report):
            if item["result"] == "passed" or item["caseId"] not in browser_cases():
                continue
            line = item.get("diagnostic", {}).get("line")
            lines.append(
                "failed " + item["caseId"] + (" at line " + str(line) if isinstance(line, int) else "")
            )
    for pattern in ("database/private.log", "manager/private.log", "cases/*/client.log"):
        kinds = (
            "OutOfMemoryError",
            "Address already in use",
            "AccessDeniedException",
            "Connection refused",
            "permission denied",
            "No such file or directory",
            "ClassNotFoundException",
            "TimeoutException",
            "UnsatisfiedLinkError",
            "Transport factory not defined",
            "ModuleNotFoundError",
            "BindException",
        )
        for path in work.glob(pattern):
            if path.is_symlink() or not path.is_file():
                continue
            with path.open("rb") as stream:
                stream.seek(max(0, path.stat().st_size - 2000000))
                data = stream.read().lower()
            for kind in kinds:
                count = data.count(kind.lower().encode())
                if count:
                    lines.append(pattern.split("/")[0] + " " + kind + " x " + str(count))
    (folder / "failure.log").write_text("\n".join(lines) + "\n")


def collect(work, arch, group, commit, run, success):
    proof = work / "proof"
    root = ROOT / "web-app/.tmp/release" / run
    results = {case: "missing" for case in groups(arch)[group]}
    valid = False
    try:
        info = candidate(arch, commit)
        save(proof / "source.json", info)
        try:
            policy(info)
        except ValueError:
            results = {case: "blocked-version" for case in results}
            raise
        build = load(proof / "build.json")
        check_build(build, arch, commit)
        export(root, proof, work)
        results = score(proof / "browser", arch, group, build)
        check_installation(proof, build, group)
        valid = success and set(results.values()) == {"passed"}
    finally:
        if not valid and set(results.values()) == {"passed"}:
            results = {c: "job-failed" for c in results}
        record = {"arch": arch, "sha": commit, "group": group, "cases": results, "passed": valid}
        save(proof / "result.json", record)
        print(json.dumps(record))
    require(valid, "Acceptance evidence incomplete")


def aggregate(inputs, output, scope, commit):
    statuses = {}
    digests = {}
    report = []
    # Compare every shard to its producer. A missing build cannot be supplied
    # by another shard, and a second archive for the same CPU cannot qualify.
    for job in jobs(scope):
        arch, group = job["arch"], job["group"]
        folder = inputs / f"telemetry-{arch}-{group}"
        expected = groups(arch)[group]
        result = {case: "missing" for case in expected}
        try:
            record = load(folder / "result.json")
            require(
                record["sha"] == commit and record["arch"] == arch and record["group"] == group, "Wrong shard"
            )
            ident = load(folder / "source.json")
            if (
                not record["passed"]
                and ident["sha"] == commit
                and ident["arch"] == arch
                and any(ident["source"][key] != REQUIRED[key] for key in ("go", "core", "contrib"))
            ):
                result = {case: "blocked-version" for case in expected}
                raise ValueError("Incompatible candidate")
            result = {case: "unverified" for case in expected}
            producer = inputs / f"telemetry-build-{arch}" / "build.json"
            require(sha(producer) == sha(folder / "build.json"), "Different build artifact")
            build = load(producer)
            check_build(build, arch, commit)
            digests[arch] = sha(producer)
            result = score(folder / "browser", arch, group, build)
            check_installation(folder, build, group)
            require(record["cases"] == result and record["passed"] is True, "Incomplete shard")
        except BAD:
            result = {c: "unverified" if status == "passed" else status for c, status in result.items()}
        statuses.update({(arch, k): v for k, v in result.items()})
        report.append({**job, "cases": result})
    valid = len(digests) == 2 and set(statuses.values()) == {"passed"}
    matrix = list(coverage(statuses))
    guides = list(guide_results(statuses))
    if scope == "full":
        valid = valid and all(row["state"] in {"passed", "preview-not-run"} for row in guides)
    save(
        output / "matrix.json",
        {
            "sha": commit,
            "scope": scope,
            "packages": digests,
            "passed": valid,
            "jobs": report,
            "coverage": matrix,
            "guides": guides,
        },
    )
    with (output / "matrix.csv").open("w", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=["sha", *matrix[0]])
        writer.writeheader()
        for row in matrix:
            writer.writerow(
                {
                    "sha": commit,
                    **row,
                    "cases": ",".join(row["cases"]),
                    "caseResults": json.dumps(row["caseResults"], sort_keys=True),
                }
            )
    lines = [
        f"## Linux telemetry · {commit}",
        "",
        "Scope `" + scope + "`. See `matrix.csv` for every source, signal, deployment and CPU.",
        "",
        "### Guided Linux VM paths",
        "",
        "| Guide | Deployment | CPU | Required signals | Result |",
        "|---|---|---|---|---|",
    ]
    for row in guides:
        lines.append(
            f"| {row['guide']} | {row['path']} | {row['arch']} | "
            f"{', '.join(row['signals']) or '—'} | {row['state']} |"
        )
    lines.extend(
        ["", "### Browser cases", "", "| Architecture | Group | Case | Result |", "|---|---|---|---|"]
    )
    for job in report:
        for case, status in job["cases"].items():
            lines.append(f"| {job['arch']} | {job['group']} | {case} | {status} |")
    (output / "matrix.md").write_text("\n".join(lines) + "\n")
    require(valid, "Both native architectures must have complete evidence for the requested scope")


if __name__ == "__main__":
    if sys.argv[1] == "failure":
        failure_report(Path(sys.argv[2]), sys.argv[3:])
    elif sys.argv[1] == "collect":
        _, _, path, cpu, shard, revision, tag, status = sys.argv
        collect(Path(path), cpu, shard, revision, tag, status == "success")
    else:
        _, _, folder, dest, mode, revision = sys.argv
        aggregate(Path(folder), Path(dest), mode, revision)
