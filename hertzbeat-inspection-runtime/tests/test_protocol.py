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

"""Offline contracts for the actual Graphon worker process."""
import json
import os
import select
from pathlib import Path
import subprocess
import sys
import copy
import io
import pytest

from hertzbeat_inspection.protocol import Envelope, ProtocolError, read_frame


def test_identity_and_size_contract():
    identity = Envelope("run-1", "nonce-1")
    assert identity.accept({"protocolVersion": 1, "runId": "run-1", "nonce": "nonce-1", "type": "cancel"})["type"] == "cancel"
    with pytest.raises(ProtocolError, match="IDENTITY_MISMATCH"):
        identity.accept({"protocolVersion": 1, "runId": "other", "nonce": "nonce-1", "type": "cancel"})
    with pytest.raises(ProtocolError, match="FRAME_TOO_LARGE"):
        read_frame(io.BytesIO(b"x" * 1_048_577))
    with pytest.raises(ProtocolError, match="INVALID_FRAME"):
        read_frame(io.BytesIO(b'{"a":1,"a":2}\n'))


@pytest.mark.parametrize("invalid", [b'{"x":NaN}\n', b'[]\n', b'{} {}\n', b'{"x":Infinity}\n'])
def test_non_json_frames_are_rejected(invalid):
    with pytest.raises(ProtocolError, match="INVALID_FRAME"):
        read_frame(io.BytesIO(invalid))


@pytest.mark.parametrize("mutation,code", [
    ("remote-schema", "UNSUPPORTED_IO_SCHEMA"), ("code-node", "NODE_NOT_ALLOWED"),
    ("model-capability", "MODEL_CAPABILITY_MISMATCH"), ("recursive-call", "WORKFLOW_CYCLE_OR_DEPTH"),
    ("missing-model", "MODEL_PROFILE_REQUIRED"),
])
def test_frozen_graph_rejects_unsupported_features_before_execution(mutation, code):
    from tests.workflow_fixture import snapshot
    from hertzbeat_inspection.engine import Host

    value = copy.deepcopy(snapshot())
    root = value["definitions"][value["root"]]
    if mutation == "remote-schema":
        root["inputSchema"] = {"$ref": "https://must-not-be-fetched.invalid/schema"}
    elif mutation == "code-node":
        root["graph"]["nodes"][1]["data"]["type"] = "code"
    elif mutation == "model-capability":
        root["graph"]["nodes"][1]["data"]["capability"] = "DETECTION"
    elif mutation == "missing-model":
        root["graph"]["nodes"][1]["data"].pop("modelProfile")
    else:
        root["graph"]["nodes"][1]["data"] = {"type": "hb.call", "workflowRef": value["root"]}
    with pytest.raises(ProtocolError, match=code):
        Host(value, None)


def test_retired_implicit_browser_action_is_rejected_before_dispatch():
    from hertzbeat_inspection.engine import Host
    from tests.workflow_fixture import snapshot
    value = snapshot()
    value["definitions"][value["root"]]["graph"]["nodes"][1]["data"]["action"] = "inspection"
    with pytest.raises(ProtocolError, match="ACTION_NOT_ALLOWED"):
        Host(value, None)


@pytest.mark.parametrize("action", ["browserCheck", "readCheck", "recordedInput"])
def test_real_worker_dispatches_only_typed_host_action_and_returns_result(action):
    from tests.workflow_fixture import snapshot

    worker = Path(__file__).parents[1] / "worker.py"
    env = {"PATH": "/usr/bin:/bin", "PYTHONPATH": os.environ["PYTHONPATH"], "PYTHONDONTWRITEBYTECODE": "1"}
    process = subprocess.Popen([sys.executable, str(worker)], env=env, stdin=subprocess.PIPE,
                               stdout=subprocess.PIPE, stderr=subprocess.PIPE, bufsize=0)
    identity = {"protocolVersion": 1, "runId": "worker-test", "nonce": "worker-nonce"}
    definition = snapshot()
    if action == "readCheck":
        node = definition["definitions"][definition["root"]]["graph"]["nodes"][1]["data"]
        node["action"] = action
        node.pop("modelProfile")
        node.pop("capability")
    if action == "recordedInput":
        node = definition["definitions"][definition["root"]]["graph"]["nodes"][1]["data"]
        node.pop("modelProfile")
        node.pop("capability")
        node.setdefault("parameters", {})["steps"] = [{"type": "input", "target": "keyUp", "value": "visual-check",
                                         "locator": {"kind": "id", "name": "keyUp"},
                                         "sourceOrigin": "https://www.selenium.dev"}]
    request = {**identity, "type": "execute", "snapshot": definition, "inputs": {"score": 8}, "timeoutMs": 5000}
    process.stdin.write((json.dumps(request) + "\n").encode())
    process.stdin.flush()
    frames, calls = [], 0
    try:
        while True:
            assert select.select([process.stdout], [], [], 6)[0], "Worker did not answer within the test deadline"
            frame = json.loads(process.stdout.readline())
            assert frame["runId"] == identity["runId"] and frame["nonce"] == identity["nonce"]
            assert frame["seq"] == len(frames) + 1
            frames.append(frame)
            if frame["type"] == "action":
                calls += 1
                assert frame["action"] == ("browserCheck" if action == "recordedInput" else action)
                if action == "browserCheck":
                    assert frame["modelProfile"] == "vision@1"
                if action == "recordedInput":
                    assert frame.get("modelProfile") is None
                    assert frame["parameters"]["steps"][0]["value"] == "visual-check"
                assert frame["inputs"] == {"score": 8}
                response = {**identity, "type": "actionResult", "requestId": frame["requestId"],
                            "success": True, "outputs": {"passed": True}}
                process.stdin.write((json.dumps(response) + "\n").encode())
                process.stdin.flush()
            if frame["type"] == "result":
                assert frame["status"] == "SUCCEEDED"
                assert frame["outputs"] == {"passed": True}
                break
        process.wait(timeout=3)
        assert process.returncode == 0
        assert calls == 1
        assert any(f["type"] == "event" and f["event"] == "GraphRunSucceededEvent" for f in frames)
    finally:
        if process.poll() is None:
            process.kill()
        process.communicate(timeout=2)


def test_login_without_profile_uses_the_open_nodes_session_or_manual_locators():
    from tests.workflow_fixture import snapshot
    from hertzbeat_inspection.engine import Host
    value = snapshot()
    nodes = value["definitions"][value["root"]]["graph"]["nodes"]
    sign_in = nodes[1]["data"]
    sign_in.update(action="browserLogin")
    sign_in.pop("modelProfile")
    sign_in.pop("capability")
    initial = {"sessionRef": "saved-session"}
    nodes.insert(1, {"id": "open", "data": {"type": "hb.action", "action": "browserOpen",
                 "parameters": initial, "outputSchema": {"type": "object"}}})
    Host(value, None)
    fields = {"mode": "manual", "readyText": "Signed in", "usernameLabel": "Account",
              "passwordLabel": "Password", "submitLabel": "Sign in"}
    initial.clear()
    initial.update(credentialRef="cred:fixture", login=fields)
    Host(value, None)
    fields["mode"] = "ai"
    with pytest.raises(ProtocolError, match="MODEL_PROFILE_REQUIRED"):
        Host(value, None)
    fields["mode"] = "manual"
    del fields["submitLabel"]
    with pytest.raises(ProtocolError, match="MODEL_PROFILE_REQUIRED"):
        Host(value, None)


def test_pure_browser_assertions_need_no_model_profile():
    from tests.workflow_fixture import snapshot
    from hertzbeat_inspection.engine import Host
    value = snapshot()
    node = value["definitions"][value["root"]]["graph"]["nodes"][1]["data"]
    node.pop("modelProfile")
    node.pop("capability")
    node["parameters"] = {"steps": [{"type": "assertText", "target": "Ready"},
                                    {"type": "assertElement", "target": "button"},
                                    {"type": "assertRequest", "target": "/orders", "value": "204"}]}
    Host(value, None)
    node["parameters"]["steps"].append({"type": "assert", "target": "The chart has a rising line"})
    with pytest.raises(ProtocolError, match="MODEL_PROFILE_REQUIRED"):
        Host(value, None)


@pytest.mark.parametrize("steps", [None, [], [{}], [{"type": "input", "target": "keyUp", "value": "x"}],
    [{"type": "assert", "target": "visible", "locator": {"kind": "id", "name": "visible"}}],
    [{"type": "navigate", "target": "/"}] * 13,
    [{"type": "unknown", "target": "keyUp", "locator": {"kind": "id", "name": "keyUp"}}],
    [{"type": "input", "target": "keyUp", "value": "visual-check", "locator": {"kind": "id", "name": "keyUp"}},
     {"type": "assert", "target": "visible"}]])
def test_model_less_non_replays_still_rejected(steps):
    from tests.workflow_fixture import snapshot
    from hertzbeat_inspection.engine import Host
    value = snapshot()
    node = value["definitions"][value["root"]]["graph"]["nodes"][1]["data"]
    node.pop("modelProfile")
    node.pop("capability")
    node.setdefault("parameters", {})["steps"] = steps
    with pytest.raises(ProtocolError, match="MODEL_PROFILE_REQUIRED"):
        Host(value, None)


@pytest.mark.parametrize("profile,code", [(None, "MODEL_PROFILE_REQUIRED"), ("", "MODEL_CAPABILITY_MISMATCH")])
def test_explicit_invalid_profile_is_not_model_free(profile, code):
    from tests.workflow_fixture import snapshot
    from hertzbeat_inspection.engine import Host
    value = snapshot()
    node = value["definitions"][value["root"]]["graph"]["nodes"][1]["data"]
    node["modelProfile"] = profile
    node["parameters"] = {"steps": [{"type": "input", "target": "keyUp", "value": "visual-check",
                                      "locator": {"kind": "id", "name": "keyUp"}}]}
    with pytest.raises(ProtocolError, match=code):
        Host(value, None)
