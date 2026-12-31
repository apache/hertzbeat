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

"""Cross-check browser operations against the job's process, SQL and response records."""

import re
from decimal import ROUND_HALF_UP, Decimal
from urllib.parse import parse_qs, urlparse

from versions import require

SCREENS = {
    "monitor-dashboard": "monitor history panels",
    "signal-route": "selected trace-log metrics http-503 http-restored",
    "service-map": "performance logs-return edges-first edges-last edges-larger edges-reload",
    "resource-scope": "registered resources rollups unassigned deployment focused",
    "time-window": "repeated missing",
    "alert-scope": "rule investigation alert-metrics alert-logs alert-traces acknowledged resolved",
    "policy-group": "policy",
    "policy-inhibit": "policy",
    "policy-silence": "policy",
    "notice-flow": "disabled",
    "system-locale": "chinese",
    "session-roundtrip": "unlocked",
    "route-ownership": "current signals",
    "managed-config": "core file-source prom-source updated-receipt",
    "collector-state": "online-1 offline online-3 intake",
}

ORDERS = {"signal-route", "service-map", "resource-scope", "alert-scope"}
MANAGED = ORDERS | {"managed-config", "collector-state"}


def same(item, **fields):
    require(all(item[k] == v for k, v in fields.items()), "Unrelated browser evidence")


def monitor(tag, read):
    probe = read("probe")
    panels = read("panels")
    require(
        probe["visits"] and panels["key"] and panels["id"] == probe["id"] and tag in panels["title"],
        "Monitor identity",
    )
    expected = {"keyword", "statusCode", "responseTime"}
    require(
        {item["name"] for item in panels["metrics"]} == expected
        and all(item["monitor"]["ids"] == [probe["id"]] for item in panels["metrics"]),
        "Wrong dashboard bindings",
    )
    samples = {f["field"]: f for f in read("samples")}
    require(set(samples) == expected, "Missing sample")
    for key, frame in samples.items():
        same(frame["monitor"], id=probe["id"], name=tag + "-review", app="api")
        require(
            frame["points"] and all(frame["start"] <= v["timestamp"] <= frame["end"] for v in frame["points"]),
            "Sample outside selected interval",
        )
        if key == "statusCode":
            require(all(v["value"] == 200 for v in frame["points"]), "Probe did not succeed")


def time_window(tag, read):
    saved = read("time")
    url = parse_qs(saved["edited"]["href"].lstrip("?"))
    same(url, timeZone=["America/Los_Angeles"], signal=["logs"])
    for args in (url, parse_qs(saved["edited"]["request"])):
        same(args, serviceName=[tag], start=["1793521447000"], end=["1793525109000"])
    require(saved["before"] == "?" + saved["after"] and not saved["sent"], "Invalid time submitted")
    same(parse_qs(saved["after"]), serviceName=[tag], start=["1772963999999"], end=["1772964600000"])


def navigation(tag, read):
    links = {
        "/observability/integration": None,
        **{"/settings/notifications/" + tab: None for tab in ("receivers", "templates", "rules")},
        **{f"/explore?signal={signal}&serviceName={tag}": signal for signal in ("metrics", "logs", "traces")},
    }
    visits = read("routes")
    require(len(visits) == len(links) and {v["url"] for v in visits} == links.keys(), "Missing navigation")
    for visit in visits:
        same(visit, status=200)
        url = visit["url"]
        dest = urlparse(visit["destination"])
        require(not dest.scheme and not dest.netloc and not dest.fragment, "External destination")
        if links[url]:
            require(dest.path == "/explore" and not dest.params, "Unexpected signal page")
            same(parse_qs(dest.query, keep_blank_values=True), signal=[links[url]], serviceName=[tag])
        elif url.startswith("/settings/notifications/"):
            paging = {"pageIndex": ["0"], "pageSize": ["8"]}
            if url.endswith("/templates"):
                paging["preset"] = ["true"]
            require(dest.path == url and not dest.params, "Unexpected notification tab")
            require(parse_qs(dest.query, keep_blank_values=True, strict_parsing=True) == paging,
                    "Unexpected notification filters")
        else:
            same(visit, destination=url)


def settings(case, tag, read):
    if case.startswith("policy-"):
        policy = read("policy")
        same(policy, type=case.removeprefix("policy-"), was=tag, now=tag + "-v2", enable=False)
        require(policy["id"] > 0 and policy["expected"], "Unknown policy")
    elif case == "notice-flow":
        n = read("notices")
        steps = ["POST receiver", "PUT receiver", "POST template", "PUT template", "POST rule"]
        expect = [s.replace(" ", " /api/notice/") for s in steps]
        require(
            n["attempts"]
            == expect + [f"DELETE /api/notice/{k}/{n[k]}" for k in ("rule", "template", "receiver")],
            "Incomplete delivery rule lifecycle",
        )
    elif case == "session-roundtrip":
        same(
            read("session"),
            returnPath="/settings/system?from=" + tag,
            authenticated=False,
            denied=401,
            path="/passport/login",
        )
    elif case == "system-locale":
        system = read("system")
        same(system, changed="zh_CN", last=system["first"])
        require(system["first"]["locale"] == "en_US", "Unexpected initial locale")
    elif case == "monitor-dashboard":
        monitor(tag, read)
    elif case == "time-window":
        time_window(tag, read)
    elif case == "route-ownership":
        navigation(tag, read)
    else:
        raise ValueError("Operation without evidence requirements")


def collector(tag, read, children):
    record = read("collector")
    require(len(children) == 2 and children[0][0] != children[1][0], "No JVM restart")
    ident = record["first"]["id"]
    for key, (_, pid) in zip(("first", "next"), children, strict=True):
        same(record[key], id=ident, pid=pid, schema=3, gateway="DISABLED")
    same(record["stopped"], id=ident, status=1, runtimeStatus=None, dispatchMonitorNum=0)
    intake = read("intake")
    require(
        "collector:edge-" + tag not in intake["available"] and "server-direct" in intake["available"],
        "Disabled intake advertised",
    )
    same(
        intake["saved"],
        collectorId="edge-" + tag,
        state="unavailable",
        capabilities=[],
        otlpHttpEndpoint=None,
        otlpGrpcEndpoint=None,
    )


def managed(tag, read, children):
    require(
        len(children) == 4 and len({java for java, _ in children}) == 1,
        "Configuration must take effect in the same JVM",
    )
    for rev in (2, 3, 4):
        config = read("revision-" + str(rev))
        report = config["report"]
        same(report, pid=children[rev - 1][1], active=rev, desired=rev)
        same(
            config["updated"],
            revision=rev,
            schemaVersion=3,
            hostMetricsEnabled=False,
            hostMetricsInterval="PT20S",
        )
        expected = ["FILE_LOG", "PROMETHEUS"][: rev - 2]
        require(sorted(s["type"] for s in report["sources"]) == expected, "A source was lost")
        for row in report["sources"]:
            same(row, name=tag, state="ACTIVE")
    data = read("changed-sources")
    logs = data["logs"]["rows"]
    require(
        len(logs) == 1
        and logs[0]["body"] == tag + "-revision-4"
        and logs[0]["resource_attributes"]["hertzbeat.config.revision"] == "4",
        "Resume or revision failed",
    )
    require(
        data["metric"] == "managed_" + tag.replace("-", "_") + "_orders"
        and '"' + data["metric"] + '"' in data["metrics"]["sql"]
        and any(data["time"]["start"] <= at <= data["time"]["end"] for at in data["scrapes"])
        and 7059 in {r["greptime_value"] for r in data["metrics"]["rows"]},
        "Missing managed scrape",
    )
    return data


def check_order_source(batch, original):
    # Only the log UID is discovered during readback. All source data must be identical.
    sent = [{k: v for k, v in record.items() if k != "logId"} for record in batch["records"]]
    require({**batch, "records": sent} == original, "Scoped orders differ from the source")


def order_rows(batch, read, service, children):
    check_order_source(batch, read("orders"))
    require(len(children) == 1 and batch["go"] == children[0][1], "Orders did not traverse the Java child")
    same(service, name=batch["checkout"], namespace=batch["namespace"], environment=batch["primary"])
    records = batch["records"]
    require(
        [x["httpStatus"] for x in records] == [200, 200, 503, 200, 200, 200, 200]
        and len({x["traceId"] for x in records}) == 7,
        "Unrelated orders",
    )
    require(
        {x["environment"] for x in records} == {batch["primary"], batch["secondary"]},
        "No counterexample environment",
    )
    primary = [x for x in records if x["environment"] == batch["primary"]]
    require(len(primary) == 5 and primary[1]["httpStatus"] == 503, "Wrong purchase scope")
    for signal in ("metrics", "logs", "traces"):
        result = read("orders-" + signal)
        same(result, signal=signal, service=service)
        rows = result["rows"]
        table = '"' + batch["metric"] + '"' if signal == "metrics" else "hertzbeat_otlp_" + signal
        require(
            len(rows) == 5
            and "FROM " + table + " " in result["sql"]
            and re.fullmatch("[a-f0-9]{64}", batch["digests"][signal]),
            "Missing order data",
        )
        if signal == "metrics":
            actual = {r["greptime_timestamp"]: r["greptime_value"] for r in rows}
            for item in primary:
                require(
                    abs(actual[item["metricTimestampMs"]] - item["metricValue"]) < 1e-6,
                    "Duration differs from measurement",
                )
            continue
        by_id = {(r["trace_id"], r["span_id"]): r for r in rows}
        for item in primary:
            row = by_id[(item["traceId"], item["spanId"])]
            attrs = row["log_attributes" if signal == "logs" else "span_attributes"]
            require(
                attrs["demo.order.id"] == item["orderId"]
                and attrs["http.response.status_code"] == item["httpStatus"],
                "Order mismatch",
            )
            if signal == "logs":
                require(row["body"] == item["body"] and attrs["log.record.uid"] == item["logId"], "Wrong log")
            else:
                same(row, span_name="POST /checkout")
    return primary


def metric_labels(labels, batch):
    same(
        labels,
        __name__=batch["metric"],
        service_name=batch["checkout"],
        service_namespace=batch["namespace"],
        deployment_environment_name=batch["primary"],
    )


def alert_trigger(fired, context, outcome):
    anchor = fired["activeAt"]
    require(fired["status"] == "firing" and anchor > 900_000, "Missing firing alert")
    same(
        context,
        alertId=fired["singleId"],
        window={"start": anchor - 900_000, "anchor": anchor, "end": anchor + 900_000},
    )
    same(outcome, acknowledged=fired["id"], resolved=fired["id"])


def alert(batch, primary, read):
    fired = read("fired")
    context = read("investigation")
    rule = read("rule")
    alert_trigger(fired, context, read("outcome"))
    same(fired["labels"], defineid=str(rule["id"]))
    same(context["collection"]["event"], outcome="FAILURE", target=fired["labels"]["instance"])
    ids = {row["traceId"] for row in primary}
    logs = {r["logId"] for r in primary}
    require(
        {r["logRecordUid"] for r in context["logs"]["records"]} == logs
        and {r["traceId"] for r in context["traces"]["traces"]} == ids,
        "Alert has wrong trace or log",
    )
    window = context["window"]
    for signal in ("metrics", "logs", "traces"):
        link = read("alert-" + signal)
        same(link, signal=signal, range={k: window[k] for k in ("start", "end")})
        actual = link["actual"]
        if signal == "metrics":
            metric_labels(actual["labels"], batch)
            total = primary[-1]["metricValue"] + primary[1]["metricValue"]
            require(
                any(
                    abs(float(v) - total) < 1e-7 and primary[-1]["metricTimestampMs"] <= ts <= window["end"]
                    for ts, v in actual["data"]
                ),
                "Wrong investigation metric",
            )
        if signal == "logs":
            require(
                len(actual) == 5 and all(any(r["body"] in text for text in actual) for r in primary),
                "Missing order log",
            )
        if signal == "traces":
            require(set(actual) == ids, "Unrelated investigation link")


def trace_filter(batch, orders, read):
    applied = read("http-applied")
    restored = read("http-restored")

    def pairs(sample):
        return [(x["traceId"], x["spanId"]) for x in sample]

    for row, filtered in ((applied["initial"], True), (applied["reload"], True), (restored, False)):
        scope = row["query"]
        same(
            scope,
            serviceName=batch["checkout"],
            serviceNamespace=batch["namespace"],
            environment=batch["primary"],
        )
        same(row["window"], start=batch["start"], end=batch["end"])
        expected = [x for x in orders if x["httpStatus"] == 503] if filtered else orders
        require(
            scope.get("attributeFilter") == ("hertzbeat.http.status_code=503" if filtered else None)
            and len(expected) == (1 if filtered else 5)
            # Clearing only HTTP status leaves the checkout service and its matched spans in scope.
            and sorted(pairs(expected)) == sorted(pairs(row["rows"])),
            "Unexpected traces for HTTP status",
        )


def pager_viewport(evidence):
    same(evidence["viewport"], width=390, height=844)
    for name in ("size", "current", "total", "previous", "next"):
        box = evidence[name]
        require(
            box
            and 0 < box["height"] < 40
            and box["width"] > 0
            and -1 <= box["x"]
            and box["x"] + box["width"] <= 391
            and -1 <= box["y"]
            and box["y"] + box["height"] <= 845,
            "Topology controls clipped or wrapping",
        )


def edge_pages(calls, read):
    by_id = {row["traceId"]: row for row in calls["records"]}
    service = calls["checkout"]
    require(
        len(by_id) == len(calls["records"]) == 26
        and {row["caller"] for row in by_id.values()} == {f"cart-{service}-{i:02d}" for i in range(1, 27)},
        "Missing distinct callers",
    )
    scope = {"namespace": calls["namespace"], "environment": calls["primary"]}

    def page(name, index, size):
        result = read("edges-" + name)
        for params in (result["request"], result["url"]):
            same(
                params,
                depth="1",
                sourceKind="all",
                environment=calls["primary"],
                start=str(calls["start"]),
                end=str(calls["end"]),
                pageIndex=str(index),
                pageSize=str(size),
            )
        graph = result["graph"]
        same(graph["edgePage"], pageIndex=index, pageSize=size, totalElements=26, hasNext=name == "first")
        nodes = {node["id"]: node for node in graph["nodes"]}
        require(
            graph["partial"] == (size == 25)
            and len(graph["edges"]) == min(size, 26 - index * size)
            and len(nodes) == len(graph["nodes"]) == len(graph["edges"]) + 1,
            "Incomplete topology page",
        )
        ids = []
        for edge in graph["edges"]:
            trace = edge["sampleTraceId"]
            require(trace in by_id, "Unrelated caller")
            record = by_id[trace]
            same(edge, sampleSpanId=record["spanId"], relationSource="otlp-trace-call")
            same(edge["redMetrics"], requestCount=1, errorCount=0)
            same(nodes[edge["sourceNodeId"]], entityName=record["caller"], **scope)
            same(nodes[edge["targetNodeId"]], entityName=service, **scope)
            ids.append(trace)
        return ids

    expected = sorted(by_id)
    require(sorted(page("first", 0, 25) + page("last", 1, 25)) == expected, "Repeated or missing edge")
    for phase in ("larger", "reload"):
        require(sorted(page(phase, 0, 50)) == expected, "Edges changed after resize or reload")


def service_return(links):
    target, result = (urlparse(links[k]) for k in ("observed", "landed"))
    require(
        links.get("transitions") == ["/explore", "/observability/services"]
        and target.path == result.path == "/observability/services"
        and bool(target.query)
        and parse_qs(target.query, keep_blank_values=True) == parse_qs(result.query, keep_blank_values=True),
        "Lost service scope on return",
    )


def check_metric_cells(points, cells):
    # The order sample is a duration in ms. Preserve raw precision separately from
    # the six significant digits rendered by the browser (newest point first).
    require(len(points) == len(cells) > 0, "Missing sample row")
    for (at, raw), cell in zip(reversed(points), cells, strict=True):
        number = float(raw)
        require(
            cell["at"] == at and 0 < number < float("inf") and float(cell["raw"]) == number,
            "Different metric sample",
        )
        value = Decimal(str(number))
        rounded = value.quantize(Decimal(1).scaleb(value.adjusted() - 5), rounding=ROUND_HALF_UP)
        label = re.fullmatch(r"([0-9]+(?:\.[0-9]+)?(?:E-?[0-9]+)?) ms", cell["text"])
        require(label and float(label[1]) == float(rounded), "Wrong duration or unit")


def focused_signals(record, batch, entity_id):
    same(
        record["identity"],
        entityId=entity_id,
        serviceName=batch["checkout"],
        serviceNamespace=batch["namespace"],
        deploymentEnvironment=batch["primary"],
    )
    same(record["summary"], requestCount=5, errorCount=1)
    require(len(record["destinations"]) == 3, "Missing registered service signal")
    for signal, href in zip(("traces", "logs", "metrics"), record["destinations"], strict=True):
        url = urlparse(href)
        require(not url.scheme and not url.netloc and url.path == "/explore", "Wrong Explore destination")
        same(
            parse_qs(url.query, keep_blank_values=True),
            serviceName=[batch["checkout"]],
            serviceNamespace=[batch["namespace"]],
            environment=[batch["primary"]],
            start=[str(batch["start"])],
            end=[str(batch["end"])],
            timeZone=["Asia/Seoul"],
            signal=[signal],
        )


def scope(case, batch, primary, read, screen):
    if case == "signal-route":
        trace_filter(batch, primary, read)
        error = primary[1]
        same(
            read("clipboard"),
            blocked=True,
            traceId=error["traceId"],
            spanId=error["spanId"],
            body=error["body"],
            logRecordUid=error["logId"],
        )
        chart = read("chart")
        for phase in ("initial", "series"):
            frame = chart[phase]["results"]["frames"][0]
            metric_labels(frame["schema"]["labels"], batch)
            require(frame["data"], "Empty chart")
        check_metric_cells(chart["series"]["results"]["frames"][0]["data"], chart["cells"])
        same(
            parse_qs(urlparse(chart["link"]).query),
            step=["1"],
            query=[batch["metric"]],
            start=[str(batch["start"])],
            end=[str(batch["end"])],
            serviceName=[batch["checkout"]],
        )
    elif case == "service-map":
        for phase in ("first", "last", "larger", "reload"):
            pager_viewport(read("viewport-" + phase))
        service_return(read("logs-return"))
        for env, errors, count in ((batch["primary"], 1, 5), (batch["secondary"], 0, 2)):
            name = "graph-" + env
            screen(name)
            graph = read(name)["graph"]
            require(
                not graph["partial"]
                and len(graph["edges"]) == 1
                and {n["entityName"] for n in graph["nodes"]} == {batch["checkout"], batch["storefront"]},
                "Wrong map",
            )
            edge = graph["edges"][0]
            same(edge["redMetrics"], requestCount=count, errorCount=errors, errorRate=errors / count)
            require(
                edge["sampleTraceId"] in {x["traceId"] for x in batch["records"] if x["environment"] == env},
                "Wrong topology trace",
            )
    elif case == "resource-scope":
        result = read("rollups")
        focused_signals(read("focused"), batch, result["identity"]["entityId"])
        same(result, state="ready", source="greptime_flow", resolutionSeconds=60)
        same(result["summary"], requestCount=5, errorCount=1, errorRate=0.2)
        same(
            result["identity"],
            serviceName=batch["checkout"],
            deploymentEnvironment=batch["primary"],
            serviceNamespace=batch["namespace"],
        )
        for row in read("orders-logs")["rows"]:
            require(
                row["resource_attributes"]["hertzbeat.entity_id"] == result["identity"]["entityId"],
                "Wrong entity",
            )
        require(
            read("unregistered")["end"] <= batch["start"]
            and sum(p["requestCount"] for p in result["series"]) == 5,
            "Wrong resource interval",
        )
    elif case == "alert-scope":
        alert(batch, primary, read)
    else:
        raise ValueError("Unknown order operation")
