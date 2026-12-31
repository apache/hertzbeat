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

"""Send uniquely correlated OTLP protobuf records only to the proven local first hop."""

import hashlib
import json
import os
import re
import socket
import sys
import time
import urllib.request
from pathlib import Path

import grpc
from opentelemetry.proto.collector.logs.v1.logs_service_pb2 import (
    ExportLogsServiceRequest,
)
from opentelemetry.proto.collector.logs.v1.logs_service_pb2_grpc import LogsServiceStub
from opentelemetry.proto.collector.metrics.v1.metrics_service_pb2 import (
    ExportMetricsServiceRequest,
)
from opentelemetry.proto.collector.metrics.v1.metrics_service_pb2_grpc import (
    MetricsServiceStub,
)
from opentelemetry.proto.collector.trace.v1.trace_service_pb2 import (
    ExportTraceServiceRequest,
)
from opentelemetry.proto.collector.trace.v1.trace_service_pb2_grpc import (
    TraceServiceStub,
)
from opentelemetry.proto.common.v1.common_pb2 import AnyValue, KeyValue


def attr(k, v):
    return KeyValue(key=k, value=AnyValue(string_value=v))


def managed_child(tag):
    assert re.fullmatch(r"hb-[a-z0-9-]+", tag)
    case = Path(os.environ["HB_RELEASE_SCRATCH"]) / tag
    pids = json.loads((case / "children.json").read_text())
    proc = Path("/proc", str(pids["go"]))
    arch = os.environ["HB_RELEASE_ARCH"]
    assert os.uname().machine == {"arm64": "aarch64", "amd64": "x86_64"}[arch]
    assert (proc / "exe").readlink() == case / f"edge/runtime/linux-{arch}/hertzbeat-otel-runtime"
    assert int(re.search(r"PPid:\s+(\d+)", (proc / "status").read_text())[1]) == pids["java"]
    return pids["go"]


def send(tag, wire, mark, kinds, wrong, service, external=False, upstream=None):
    assert re.fullmatch(r"hb-[a-z0-9-]+", tag)
    assert re.fullmatch(r"[a-z0-9_]+", mark)
    assert wire in ("grpc", "http")
    assert kinds and set(kinds) <= {"metrics", "logs", "traces"}
    if not external:
        managed_child(tag)
    resources = {"service.name": service["name"]}
    names = {
        "name": "service.name",
        "namespace": "service.namespace",
        "environment": "deployment.environment.name",
        "serviceInstanceId": "service.instance.id",
    }
    if external:
        assert wrong == "none" and upstream == {key: service[field] for field, key in names.items()}
        resources = upstream
    else:
        assert upstream is None
        if wrong != "none":
            for k, v in names.items():
                resources[v] = service[k] + ("-other" if k == wrong else "")
    start = time.time_ns() - (240_000_000_000 if wrong == "time" else 0)
    service = resources["service.name"]
    traceid = hashlib.sha256((mark + "-trace").encode()).digest()[:16]
    spanid = hashlib.sha256((mark + "-span").encode()).digest()[:8]
    value = 1 + int.from_bytes(traceid[:2])
    name = "hybrid_" + mark
    logline = "order fulfilled " + mark
    spanname = "order/" + mark
    items = {}
    if kinds == "all" or "metrics" in kinds:
        msg = ExportMetricsServiceRequest()
        rm = msg.resource_metrics.add()
        sm = rm.scope_metrics.add()
        sm.scope.name = "release.hybrid." + mark
        metric = sm.metrics.add(name=name, description="Processed requests")
        d = metric.gauge.data_points.add(time_unix_nano=start, as_double=value)
        d.attributes.append(attr("hb_case", mark))
        items["metrics"] = (msg, rm, MetricsServiceStub)
    if kinds == "all" or "logs" in kinds:
        msg = ExportLogsServiceRequest()
        rl = msg.resource_logs.add()
        sl = rl.scope_logs.add()
        sl.scope.name = "release.hybrid." + mark
        r = sl.log_records.add(
            time_unix_nano=start,
            observed_time_unix_nano=start,
            body=AnyValue(string_value=logline),
            severity_number=9,
            severity_text="INFO",
            trace_id=traceid,
            span_id=spanid,
        )
        r.attributes.append(attr("hb_case", mark))
        items["logs"] = (msg, rl, LogsServiceStub)
    if kinds == "all" or "traces" in kinds:
        msg = ExportTraceServiceRequest()
        rtx = msg.resource_spans.add()
        st = rtx.scope_spans.add()
        st.scope.name = "release.hybrid." + mark
        span = st.spans.add(
            trace_id=traceid,
            span_id=spanid,
            name=spanname,
            kind=2,
            start_time_unix_nano=start - 12000000,
            end_time_unix_nano=start,
        )
        span.attributes.append(attr("hb_case", mark))
        items["traces"] = (msg, rtx, TraceServiceStub)

    ep = "127.0.0.1:" + ("4317" if wire == "grpc" else "4318")
    sent = []
    for sig, (msg, r, stub) in items.items():
        r.resource.attributes.extend(attr(k, v) for k, v in resources.items())
        data = msg.SerializeToString()
        if wire == "http":
            request = urllib.request.Request(
                "http://" + ep + "/v1/" + sig, data=data, headers={"Content-Type": "application/x-protobuf"}
            )
            with urllib.request.urlopen(request, timeout=10) as response:
                assert response.status == 200
                result = response.read()
        else:
            with grpc.insecure_channel(ep) as channel:
                result = stub(channel).Export(msg, timeout=10).SerializeToString()
        assert result in (b"", b"\x0a\x00")
        sent.append(
            {"signal": sig, "at": time.time_ns() // 1000000, "sha256": hashlib.sha256(data).hexdigest()}
        )
    return {
        "mark": mark,
        "wire": wire,
        "resources": resources,
        "control": wrong,
        "endpoint": ep,
        "metric": name,
        "value": value,
        "log": logline,
        "span": spanname,
        "traceId": traceid.hex(),
        "spanId": spanid.hex(),
        "time": start // 1000000,
        "sent": sent,
    }


if __name__ == "__main__":
    if (
        not __debug__
        or os.getuid() == 0
        or os.environ.get("HB_RELEASE_DISPOSABLE") != "1"
        or socket.if_nameindex() != [(1, "lo")]
    ):
        raise RuntimeError("Run only in the loopback sandbox")
    print(json.dumps(send(**json.load(sys.stdin))))
