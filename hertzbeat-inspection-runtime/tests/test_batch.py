# Licensed to the Apache Software Foundation (ASF) under one or more
# contributor license agreements.  See the NOTICE file distributed with
# this work for additional information regarding copyright ownership.
# The ASF licenses this file to You under the Apache License, Version 2.0
# (the "License"); you may not use this file except in compliance with
# the License.  You may obtain a copy of the License at
#
#     http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.

"""Real Graphon container scheduling with synthetic host actions, no model/network."""
import copy
import threading
import time
from types import SimpleNamespace

from hertzbeat_inspection.engine import execute
from tests.workflow_fixture import snapshot


def batch_snapshot():
    value = snapshot()
    child = copy.deepcopy(value["definitions"][value["root"]])
    child["graph"]["nodes"][1]["data"]["action"] = "readCheck"
    child["graph"]["nodes"][1]["data"].pop("modelProfile")
    child["graph"]["nodes"][1]["data"].pop("capability")
    value["definitions"]["child@1"] = child
    parent = value["definitions"][value["root"]]
    parent["inputSchema"] = {"type": "object", "properties": {"items": {"type": "array", "items": {"type": "integer"}}}, "required": ["items"]}
    parent["outputSchema"] = {"type": "object", "properties": {"results": {"type": "array"}}}
    parent["graph"]["nodes"][1] = {"id": "batch", "data": {"type": "hb.foreach", "workflowRef": "child@1", "itemsSelector": ["start", "items"], "itemInput": "score", "concurrency": 2}}
    parent["graph"]["nodes"][2]["data"]["outputs"] = [{"variable": "results", "value_selector": ["batch", "results"]}]
    parent["graph"]["edges"] = [{"source": "start", "target": "batch"}, {"source": "batch", "target": "end"}]
    return value


class SyntheticTransport:
    identity = SimpleNamespace(run_id="synthetic-batch")
    deadline = float("inf")
    failure_code = None
    def __init__(self):
        self.lock = threading.Lock()
        self.active = self.maximum = 0
        self.seen = []
        self.scopes = []
        self.requests = []
        self.invocations = []
    def check_running(self):
        pass
    def send(self, *args, **kwargs):
        if args[0] == "invocation":
            self.invocations.append(kwargs)
    def action(self, **request):
        with self.lock:
            self.active += 1
            self.maximum = max(self.maximum, self.active)
            self.seen.append(request["inputs"]["score"])
            self.scopes.append(request["executionScopeId"])
            self.requests.append(request)
        time.sleep(.03)
        with self.lock:
            self.active -= 1
        return {"passed": request["inputs"]["score"] % 2 == 0}


def test_dynamic_items_use_isolated_child_frames_and_bounded_parallelism():
    host = SyntheticTransport()
    result = execute(batch_snapshot(), {"items": list(range(10))}, host)
    assert result["status"] == "SUCCEEDED", result
    assert result["outputs"]["results"] == [{"passed": n % 2 == 0} for n in range(10)]
    assert sorted(host.seen) == list(range(10))
    assert host.maximum == 2
    assert len(set(host.scopes)) == 10
    assert all(scope.startswith("child:") for scope in host.scopes)


def test_parallel_invocation_identity_is_engine_owned_and_preserves_parentage():
    host = SyntheticTransport()
    result = execute(batch_snapshot(), {"items": [2, 3]}, host)
    assert result["status"] == "SUCCEEDED", result
    started = [item for item in host.invocations if item["state"] == "STARTED"]
    assert len(started) == 3
    root = next(item for item in started if item["executionScopeId"] == "root")
    children = [item for item in started if item["parentInvocationId"] == root["invocationId"]]
    assert len(children) == 2
    assert len({item["invocationId"] for item in children}) == 2
    for request in host.requests:
        child = next(item for item in children if item["invocationId"] == request["invocationId"])
        assert request["parentInvocationId"] == root["invocationId"]
        assert request["executionScopeId"] == child["executionScopeId"]
        assert child["callerNodeId"] == "batch"
    finished = [item for item in host.invocations if item["state"] == "COMPLETED"]
    assert len(finished) == 3


def test_empty_batch_has_no_action():
    host = SyntheticTransport()
    result = execute(batch_snapshot(), {"items": []}, host)
    assert result["status"] == "SUCCEEDED", result
    assert result["outputs"] == {"results": []}
    assert host.seen == []


def test_repeated_calls_to_same_frozen_child_keep_distinct_identity():
    value = batch_snapshot()
    parent = value["definitions"][value["root"]]
    child = value["definitions"]["child@1"]
    parent["inputSchema"] = copy.deepcopy(child["inputSchema"])
    parent["outputSchema"] = copy.deepcopy(child["outputSchema"])
    calls = [{"id": name, "data": {"type": "hb.call", "workflowRef": "child@1",
              "inputs": {"score": ["start", "score"]}}} for name in ["first", "second"]]
    parent["graph"]["nodes"] = [parent["graph"]["nodes"][0], *calls,
        {"id": "end", "data": {"type": "end", "outputs": [{"variable": "passed", "value_selector": ["second", "passed"]}]}}]
    parent["graph"]["edges"] = [{"source": a, "target": b} for a, b in
                                  [("start", "first"), ("first", "second"), ("second", "end")]]
    host = SyntheticTransport()
    assert execute(value, {"score": 2}, host)["status"] == "SUCCEEDED"
    assert len(host.requests) == 2
    first, second = host.requests
    assert first["workflowRef"] == second["workflowRef"] == "child@1"
    assert first["invocationId"] != second["invocationId"]
    assert first["executionScopeId"] != second["executionScopeId"]
    assert first["parentInvocationId"] == second["parentInvocationId"]


def test_invalid_runtime_array_fails_before_any_child_action():
    value = batch_snapshot()
    value["definitions"][value["root"]]["inputSchema"]["properties"]["items"] = {"type": "string"}
    host = SyntheticTransport()
    result = execute(value, {"items": "not a JSON array"}, host)
    assert result["status"] == "FAILED", result
    assert result["errorCode"] == "BATCH_ITEMS_INVALID", result
    assert host.seen == []
