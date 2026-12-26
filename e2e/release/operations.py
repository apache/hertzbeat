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
    "signal-route": "selected trace-log metrics http-503 http-restored",
    "alert-scope": "rule investigation alert-metrics alert-logs alert-traces acknowledged resolved",
}


def same(item, **fields):
    require(all(item[k] == v for k, v in fields.items()), "Unrelated browser evidence")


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

    def pairs(sample, key="spanId"):
        return [(x["traceId"], x[key]) for x in sample]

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
            and sorted(pairs(expected, "spanId" if filtered else "rootSpanId")) == sorted(pairs(row["rows"])),
            "Unexpected traces for HTTP status",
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


def scope(case, batch, primary, read):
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
    elif case == "alert-scope":
        alert(batch, primary, read)
