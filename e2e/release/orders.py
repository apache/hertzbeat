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

"""Record real loopback purchases before sending their observations through the managed child."""

import hashlib
import http.client
import json
import os
import re
import secrets
import socket
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, HTTPServer

from opentelemetry.proto.collector.logs.v1.logs_service_pb2 import (
    ExportLogsServiceRequest,
)
from opentelemetry.proto.collector.metrics.v1.metrics_service_pb2 import (
    ExportMetricsServiceRequest,
)
from opentelemetry.proto.collector.trace.v1.trace_service_pb2 import (
    ExportTraceServiceRequest,
)
from opentelemetry.proto.common.v1.common_pb2 import AnyValue, KeyValue
from opentelemetry.proto.trace.v1.trace_pb2 import Span, Status
from sender import managed_child

tr = ExportTraceServiceRequest()
lg = ExportLogsServiceRequest()
mt = ExportMetricsServiceRequest()
records = []
method = "POST /checkout"


def attributes(data):
    for k, v in data.items():
        yield KeyValue(key=k, value=AnyValue(int_value=v) if type(v) is int else AnyValue(string_value=v))


def make(group, kind, service, env):
    data = {
        "service.name": service,
        "service.namespace": namespace,
        "deployment.environment.name": env,
        "service.instance.id": instance if service == checkout and env == primary else service + "-" + env,
        "service.version": "2.0.0",
    }
    r = group.add()
    r.resource.attributes.extend(attributes(data))
    scope = getattr(r, "scope_" + kind).add()
    scope.scope.name = "rc-loopback-http"
    return scope


def span(d, group, parent, ident, kind, start, end, route):
    s = group.spans.add(
        trace_id=d["trace"],
        span_id=ident,
        parent_span_id=parent,
        kind=kind,
        name="POST " + route,
        start_time_unix_nano=start,
        end_time_unix_nano=end,
    )
    attrs = {
        "http.request.method": "POST",
        "http.route": route,
        "http.response.status_code": d["status"],
        "demo.order.id": d["id"],
    }
    if kind == Span.SPAN_KIND_CLIENT:
        attrs.update({"peer.service": checkout, "server.address": "127.0.0.1", "server.port": backend_port})
    s.attributes.extend(attributes(attrs))
    s.status.code = Status.STATUS_CODE_OK if d["status"] == 200 else Status.STATUS_CODE_ERROR
    if d["status"] != 200:
        s.status.message = d["message"]


def submit(port, route, data, trace, ident):
    c = http.client.HTTPConnection("127.0.0.1", port, timeout=4)
    try:
        c.request(
            "POST",
            route,
            body=json.dumps(data),
            headers={
                "Content-Type": "application/json",
                "traceparent": "00-" + trace.hex() + "-" + ident.hex() + "-01",
            },
        )
        r = c.getresponse()
        return r.status, json.loads(r.read())
    finally:
        c.close()


class Base(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def begin(self):
        self.at = time.time_ns()
        _, trace_id, span_id, _ = self.headers["traceparent"].split("-")
        self.parent = bytes.fromhex(span_id)
        self.ident = secrets.token_bytes(8)
        self.doc = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        self.doc["trace"] = bytes.fromhex(trace_id)

    def reply(self, code, body):
        self.doc.update(status=code, **body)
        buf = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(buf)))
        self.end_headers()
        self.wfile.write(buf)
        self.fin = time.time_ns()


class Cart(Base):
    def do_POST(self):
        self.begin()
        d = self.doc
        tid = secrets.token_bytes(8)
        sent = time.time_ns()
        if d.get("crossWindow"):
            # Let the real caller and checkout fall on opposite sides of a millisecond boundary.
            time.sleep(0.005)
        code, body = submit(
            backend_port, "/checkout", {k: d[k] for k in ["id", "quantity", "env"]}, d["trace"], tid
        )
        received = time.time_ns()
        d.update(status=code, **body)
        s = make(tr.resource_spans, "spans", storefront, d["env"])
        span(d, s, b"", self.ident, Span.SPAN_KIND_SERVER, self.at, time.time_ns(), self.path)
        span(d, s, self.ident, tid, Span.SPAN_KIND_CLIENT, sent, received, "/checkout")
        self.reply(code, body)


class Checkout(Base):
    def do_POST(self):
        self.begin()
        d = self.doc
        env = d["env"]
        caller = storefront
        ok = d["quantity"] <= 3
        self.reply(
            200 if ok else 503,
            {"message": "checkout accepted" if ok else "inventory unavailable", "orderId": d["id"]},
        )
        span(
            d,
            make(tr.resource_spans, "spans", checkout, env),
            self.parent,
            self.ident,
            Span.SPAN_KIND_SERVER,
            self.at,
            self.fin,
            self.path,
        )
        log = make(lg.resource_logs, "logs", checkout, env).log_records.add(
            time_unix_nano=self.fin,
            observed_time_unix_nano=self.fin,
            severity_number=9 if ok else 17,
            severity_text="INFO" if ok else "ERROR",
            trace_id=d["trace"],
            span_id=self.ident,
            body=AnyValue(string_value=d["message"] + " " + d["id"]),
        )
        log.attributes.extend(
            attributes(
                {
                    "demo.order.id": d["id"],
                    "http.response.status_code": d["status"],
                    "http.route": self.path,
                    "cart.quantity": d["quantity"],
                }
            )
        )
        duration = (self.fin - self.at) / 1000000
        m = make(mt.resource_metrics, "metrics", checkout, env).metrics.add(
            name=metric_name, unit="ms", description="Elapsed time for a loopback POST /checkout request"
        )
        pt = m.gauge.data_points.add(time_unix_nano=self.fin, as_double=duration)
        pt.attributes.extend(attributes({"http.route": self.path, "http.response.status_code": d["status"]}))
        records.append(
            {
                "traceId": d["trace"].hex(),
                "spanId": self.ident.hex(),
                "orderId": d["id"],
                "httpStatus": d["status"],
                "service": checkout,
                "caller": caller,
                "serviceNamespace": namespace,
                "environment": env,
                "spanStartNs": self.at,
                "spanEndNs": self.fin,
                "body": d["message"] + " " + d["id"],
                "method": method,
                "spans": 3,
                "logs": 1,
                "metric": metric,
                "metricTimestampMs": self.fin // 1000000,
                "metricValue": duration,
            }
        )


def run(service, *, topology=False):
    global checkout, storefront, instance, namespace, primary, backend_port, metric, metric_name
    assert os.getenv("HB_RELEASE_DISPOSABLE") == "1" and os.getuid() != 0
    assert [n for _, n in socket.if_nameindex()] == ["lo"]
    checkout = service["name"]
    pid = managed_child(checkout)
    assert all(re.fullmatch(r"[a-z0-9-]+", v) for v in service.values())
    storefront = "cart-" + checkout
    instance = service["serviceInstanceId"]
    namespace = service["namespace"]
    primary = "pages-" + checkout if topology else service["environment"]
    secondary = "qa-" + primary
    metric_name = "checkout_" + checkout.replace("-", "_") + "_duration"
    metric = metric_name + "_milliseconds"
    start = int(time.time() * 1000) - 1000
    with HTTPServer(("127.0.0.1", 0), Checkout) as server, HTTPServer(("127.0.0.1", 0), Cart) as front:
        backend_port = server.server_port
        tasks = [threading.Thread(target=s.serve_forever, daemon=True) for s in (server, front)]
        for t in tasks:
            t.start()
        try:
            sequence = secrets.token_hex(3)
            # The page test needs distinct callers, not 26 observations of one edge.
            requests = (
                [(primary, 1)] * 26
                if topology
                else [
                    (primary, 1),
                    (secondary, 2),
                    (primary, 12),
                    (secondary, 1),
                    (primary, 2),
                    (primary, 1),
                    (primary, 2),
                ]
            )
            for i, (env, qty) in enumerate(requests):
                if topology:
                    storefront = f"cart-{checkout}-{i + 1:02d}"
                order = {"id": f"{checkout}-{sequence}-{i + 1}", "env": env, "quantity": qty}
                if topology and i == 0:
                    order["crossWindow"] = True
                code, reply = submit(
                    front.server_port, "/purchase", order, secrets.token_bytes(16), secrets.token_bytes(8)
                )
                assert reply["orderId"] == order["id"] and code == (503 if qty > 3 else 200)
                if not topology:
                    time.sleep(1.07)
        finally:
            server.shutdown()
            front.shutdown()
            for t in tasks:
                t.join(3)
    assert len(records) == len({x["traceId"] for x in records}) == len(requests)
    roots = {}
    for resource in tr.resource_spans:
        for scope in resource.scope_spans:
            for item in scope.spans:
                if not item.parent_span_id:
                    trace_id = item.trace_id.hex()
                    assert trace_id not in roots
                    roots[trace_id] = item.span_id.hex()
    assert set(roots) == {record["traceId"] for record in records}
    for record in records:
        record["rootSpanId"] = roots[record["traceId"]]
        assert record["rootSpanId"] != record["spanId"]
    if topology:
        start = records[0]["spanStartNs"] // 1_000_000
    end = int(time.time() * 1000)
    digests = {}
    signals = [("traces", tr)] if topology else [("traces", tr), ("logs", lg), ("metrics", mt)]
    for signal, msg in signals:
        assert managed_child(checkout) == pid
        raw = msg.SerializeToString()
        connection = http.client.HTTPConnection("127.0.0.1", 4318, timeout=8)
        try:
            connection.request(
                "POST", "/v1/" + signal, body=raw, headers={"Content-Type": "application/x-protobuf"}
            )
            response = connection.getresponse()
            assert response.status == 200 and response.read() in (b"", b"\x0a\x00")
            digests[signal] = hashlib.sha256(raw).hexdigest()
        finally:
            connection.close()
    return {
        "records": records,
        "primary": primary,
        "secondary": secondary,
        "checkout": checkout,
        "storefront": storefront,
        "namespace": namespace,
        "metric": metric,
        "start": start,
        "end": end,
        "go": pid,
        "digests": digests,
    }


if __name__ == "__main__":
    service = json.load(sys.stdin)
    topology = service.pop("topology", False)
    print(json.dumps(run(service, topology=topology)))
