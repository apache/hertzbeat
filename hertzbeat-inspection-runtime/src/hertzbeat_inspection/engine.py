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

"""Restricted Graphon host. Graphon alone schedules graph nodes and child frames."""
import json
import time

from jsonschema import Draft7Validator
from pydantic import Field

from graphon.engine import Engine
from graphon.entities.base_node_data import BaseNodeData
from graphon.enums import NodeExecutionType, WorkflowNodeExecutionStatus
from graphon.graph.graph import Graph
from graphon.node_events.base import NodeRunResult
from graphon.node_events.node import StreamCompletedEvent
from graphon.nodes.base.node import Node
from graphon.nodes.container_effects import ContainerExecutionResult, ContainerNodeRunResult, CustomContainerRequest, build_container_value
from graphon.nodes.end.end_node import EndNode
from graphon.nodes.if_else.if_else_node import IfElseNode
from graphon.nodes.start.start_node import StartNode
from graphon.runtime.container_state import CustomContainerFrameState
from graphon.runtime.execution import ROOT_FRAME_ID
from graphon.runtime.init_params import InitParams
from graphon.runtime.ready_queue import ResumeTask
from graphon.runtime.runtime_state import RuntimeState
from graphon.runtime.variable_pool import VariablePool

from .protocol import ProtocolError
from .invocations import Invocations

ACTIONS = {"language", "detection", "report", "save", "mail", "readCheck", "browserOpen", "browserLogin", "browserReady", "browserCheck", "browserClose"}
SCHEMA_KEYS = {"type", "properties", "required", "additionalProperties", "items", "enum",
               "minimum", "maximum", "minLength", "maxLength", "minItems", "maxItems", "description"}


def model_free_login(nodes):
    """Login consumes the session or explicit manual locators declared on its scope's open node."""
    scopes = [node["data"].get("parameters") for node in nodes
              if node["data"].get("type") == "hb.action" and node["data"].get("action") == "browserOpen"]
    if len(scopes) != 1 or not isinstance(scopes[0], dict):
        return False
    scope = scopes[0]
    session = scope.get("sessionRef")
    if isinstance(session, str) and session.strip():
        return True
    credential, fields = scope.get("credentialRef"), scope.get("login")
    return (isinstance(credential, str) and credential.startswith("cred:")
            and isinstance(fields, dict) and fields.get("mode") == "manual"
            and all(isinstance(fields.get(key), str) and fields[key].strip()
                    for key in ("readyText", "usernameLabel", "passwordLabel", "submitLabel")))


def model_free_browser_candidate(data):
    """Skip only the duplicate model gate; Java freeze and host dispatch remain the semantic-validation authority."""
    parameters = data.get("parameters")
    steps = parameters.get("steps") if isinstance(parameters, dict) else None
    if not isinstance(steps, list) or not 1 <= len(steps) <= 12:
        return False
    for step in steps:
        if not isinstance(step, dict) or not isinstance(step.get("target"), str):
            return False
        if step.get("type") in ("navigate", "assertText", "assertElement", "assertRequest"):
            continue
        if step.get("type") not in {"tap", "input", "select", "check", "scroll", "key", "drag", "dragdrop"}:
            return False
        if not isinstance(step.get("locator"), dict):
            return False
    return True


def validate_schema(schema, depth=0):
    # A bounded local schema subset cannot resolve remote $ref documents or run user regexes.
    if not isinstance(schema, dict) or depth > 16 or set(schema) - SCHEMA_KEYS:
        raise ProtocolError("UNSUPPORTED_IO_SCHEMA")
    if "properties" in schema:
        properties = schema["properties"]
        if not isinstance(properties, dict) or len(properties) > 128:
            raise ProtocolError("UNSUPPORTED_IO_SCHEMA")
        for value in properties.values():
            validate_schema(value, depth + 1)
    for key in ("items", "additionalProperties"):
        if key in schema and isinstance(schema[key], dict):
            validate_schema(schema[key], depth + 1)
    items = schema.get("items")
    if isinstance(items, list):
        if len(items) > 128:
            raise ProtocolError("UNSUPPORTED_IO_SCHEMA")
        for item in items:
            if not isinstance(item, bool):
                validate_schema(item, depth + 1)
    try:
        Draft7Validator.check_schema(schema)
    except Exception as exc:
        raise ProtocolError("INVALID_SCHEMA") from exc


def validate(schema, value, code):
    if not isinstance(schema, dict) or not isinstance(value, dict):
        raise ProtocolError(code)
    try:
        validate_schema(schema)
        if not Draft7Validator(schema).is_valid(value):
            raise ProtocolError(code)
    except ProtocolError:
        raise
    except Exception as exc:
        raise ProtocolError("INVALID_SCHEMA") from exc


def inputs_from(pool, selectors):
    values = {}
    for key, selector in selectors.items():
        value = pool.get(selector)
        if value is None:
            raise ProtocolError("INPUT_NOT_AVAILABLE")
        values[key] = value.to_object()
    return values


class ActionData(BaseNodeData):
    action: str
    modelProfile: str | None = None
    capability: str | None = None
    inputs: dict[str, list[str]] = Field(default_factory=dict)
    parameters: dict = Field(default_factory=dict)
    outputSchema: dict


class ActionNode(Node[ActionData]):
    node_type = "hb.action"
    execution_type = NodeExecutionType.EXECUTABLE

    @classmethod
    def version(cls):
        return "1"

    def _run(self):
        host = self._run_context["host"]
        data = self.node_data
        outputs = host.transport.action(nodeId=self.id, nodeRunId=self._node_execution_id,
            workflowRef=self._run_context["ref"], **host.invocations.action_identity(self._run_context["scope"]), action=data.action,
            modelProfile=data.modelProfile, capability=data.capability,
            parameters=data.parameters, inputs=inputs_from(self.runtime_state.variable_pool, data.inputs))
        try:
            validate(data.outputSchema, outputs, "ACTION_OUTPUT_SCHEMA")
        except ProtocolError as exc:
            host.transport.failure_code = host.transport.failure_code or str(exc)
            raise
        return NodeRunResult(status=WorkflowNodeExecutionStatus.SUCCEEDED, outputs=outputs)


class CallData(BaseNodeData):
    workflowRef: str
    inputs: dict[str, list[str]] = Field(default_factory=dict)


class BatchData(CallData):
    itemsSelector: list[str]
    itemInput: str
    concurrency: int = Field(default=1, ge=1, le=4)


class CallNode(Node[CallData]):
    node_type = "hb.call"
    execution_type = NodeExecutionType.CONTAINER

    @classmethod
    def version(cls):
        return "1"

    def _run(self):
        yield CustomContainerRequest(payload=json.dumps({"ref": self.node_data.workflowRef,
            "inputs": inputs_from(self.runtime_state.variable_pool, self.node_data.inputs)}))

    def _resume_container_events(self, *, result):
        if not isinstance(result, ContainerExecutionResult):
            raise ProtocolError("UNEXPECTED_CHILD_RESULT")
        yield StreamCompletedEvent(node_run_result=result.node_run_result.to_node_run_result())


class BatchNode(Node[BatchData]):
    node_type = "hb.foreach"
    execution_type = NodeExecutionType.CONTAINER

    @classmethod
    def version(cls):
        return "1"

    def _run(self):
        items = self.runtime_state.variable_pool.get(self.node_data.itemsSelector)
        items = items.to_object() if items is not None else None
        if isinstance(items, str):
            try:
                items = json.loads(items)
            except (ValueError, TypeError):
                self._run_context["host"].transport.failure_code = "BATCH_ITEMS_INVALID"
                raise ProtocolError("BATCH_ITEMS_INVALID") from None
        if not isinstance(items, list) or len(items) > 100:
            self._run_context["host"].transport.failure_code = "BATCH_ITEMS_LIMIT"
            raise ProtocolError("BATCH_ITEMS_LIMIT")
        yield CustomContainerRequest(payload=json.dumps({"ref": self.node_data.workflowRef,
            "inputs": inputs_from(self.runtime_state.variable_pool, self.node_data.inputs),
            "items": items, "itemInput": self.node_data.itemInput, "concurrency": self.node_data.concurrency}))

    def _resume_container_events(self, *, result):
        if not isinstance(result, ContainerExecutionResult):
            raise ProtocolError("UNEXPECTED_CHILD_RESULT")
        yield StreamCompletedEvent(node_run_result=result.node_run_result.to_node_run_result())


NODE_TYPES = {"start": StartNode, "end": EndNode, "if-else": IfElseNode,
              "hb.action": ActionNode, "hb.call": CallNode, "hb.foreach": BatchNode}


class Factory:
    def __init__(self, state, host, ref, graph, scope="root"):
        self.state, self.host, self.ref, self.graph, self.scope = state, host, ref, graph, scope

    def with_runtime_state(self, state):
        return Factory(state, self.host, self.ref, self.graph, self.scope)

    def with_graph_config(self, graph):
        return Factory(self.state, self.host, self.ref, graph, self.scope)

    def validate_node(self, config):
        kind = config["data"].type
        if kind not in NODE_TYPES:
            raise ProtocolError("NODE_NOT_ALLOWED")
        cls = NODE_TYPES[kind]
        data = cls.validate_node_data(config["data"])
        if data.version != "1" or data.retry_config.retry_enabled:
            raise ProtocolError("UNSUPPORTED_NODE_VERSION_OR_RETRY")
        return cls.execution_type

    def create_node(self, config):
        self.validate_node(config)
        cls = NODE_TYPES[config["data"].type]
        params = InitParams(workflow_id=self.state.graph_execution.workflow_id, graph_config=self.graph,
            call_depth=0, run_context={"host": self.host, "ref": self.ref, "scope": self.scope})
        return cls(config["id"], cls.validate_node_data(config["data"]), init_params=params, runtime_state=self.state)


class ChildHandler:
    node_type = "hb.call"

    def __init__(self, frames, host):
        self.frames, self.host = frames, host
        self.references, self.errors = {}, {}

    def handle_request(self, *, invocation_id, request):
        if not isinstance(request, CustomContainerRequest):
            raise ProtocolError("INVALID_CHILD_REQUEST")
        payload = json.loads(request.payload)
        self.start_child(invocation_id, payload["ref"], payload["inputs"])

    def start_child(self, invocation_id, reference, inputs, suffix=""):
        self.host.reserve_child()
        definition = self.host.definitions[reference]
        validate(definition["inputSchema"], inputs, "CHILD_INPUT_SCHEMA")
        root = self.frames[ROOT_FRAME_ID].state
        run = root.get_container_run(invocation_id)
        parent = self.frames[run.frame_id].state
        pool = VariablePool()
        for key, value in inputs.items():
            pool.add(["start", key], value)
        state = RuntimeState(variable_pool=pool, start_at=parent.start_at,
            ready_queue=parent.ready_queue, deferred_ready_queue=parent.deferred_ready_queue,
            graph_execution=parent.graph_execution)
        frame_id = "child:" + invocation_id + suffix
        self.host.invocations.start(frame_id, reference, run.frame_id, run.node_id, self.node_type)
        frame = self.frames.create(frame_id=frame_id, container_id=run.node_id,
                                   graph=self.host.graph(state, reference, frame_id), state=state)
        root.put_container_frame(CustomContainerFrameState(frame_id=frame_id, parent_invocation_id=invocation_id,
                                  runtime_data=state.snapshot_frame(copy_variable_pool=False)))
        self.references[frame_id] = reference
        frame.scheduler.enqueue_node("start")
        return frame_id

    def restore_frame(self, frame_state):
        # Durable resume must arrive through Manager's versioned checkpoint protocol.
        raise ProtocolError("RESUME_NOT_AVAILABLE")

    def prepare_frame_event(self, *, frame, event):
        event.container_id = frame.frame_id

    def should_emit(self, *, event):
        return True

    def record_frame_failure(self, *, frame, event):
        self.errors[frame.frame_id] = "CHILD_EXECUTION_FAILED"

    def complete_frame_if_ready(self, frame):
        if not frame.scheduler.is_execution_complete():
            return
        root = self.frames[ROOT_FRAME_ID].state
        saved = root.get_container_frame(frame.frame_id)
        error = self.errors.get(frame.frame_id)
        if not error:
            validate(self.host.definitions[self.references[frame.frame_id]]["outputSchema"], frame.state.outputs, "CHILD_OUTPUT_SCHEMA")
        result = ContainerExecutionResult(metadata={}, steps=frame.state.node_run_steps,
            node_run_result=ContainerNodeRunResult(status=WorkflowNodeExecutionStatus.FAILED if error else WorkflowNodeExecutionStatus.SUCCEEDED,
                outputs={k: build_container_value(v) for k, v in frame.state.outputs.items()}, error=error or ""))
        root.enqueue_ready_task(ResumeTask(invocation_id=saved.parent_invocation_id, result=result))
        self.host.invocations.finish(frame.frame_id, bool(error), frame.state.outputs)
        root.pop_container_frame(frame.frame_id)
        self.frames.remove(frame.frame_id)
        self.references.pop(frame.frame_id)
        self.errors.pop(frame.frame_id, None)


class BatchHandler(ChildHandler):
    node_type = "hb.foreach"

    def __init__(self, frames, host):
        super().__init__(frames, host)
        self.batches, self.indices = {}, {}

    def handle_request(self, *, invocation_id, request):
        payload = json.loads(request.payload)
        # Validate every item before dispatch, so a late malformed item cannot cause partial side effects.
        schema = self.host.definitions[payload["ref"]]["inputSchema"]
        for item in payload["items"]:
            validate(schema, {**payload["inputs"], payload["itemInput"]: item}, "CHILD_INPUT_SCHEMA")
        self.batches[invocation_id] = {**payload, "next": 0, "active": 0, "results": [None] * len(payload["items"]), "error": None}
        self.advance(invocation_id)

    def advance(self, invocation):
        batch = self.batches[invocation]
        while not batch["error"] and batch["active"] < batch["concurrency"] and batch["next"] < len(batch["items"]):
            self.host.transport.check_running()
            index = batch["next"]
            inputs = {**batch["inputs"], batch["itemInput"]: batch["items"][index]}
            frame_id = self.start_child(invocation, batch["ref"], inputs, ":" + str(index))
            self.indices[frame_id] = (invocation, index)
            batch["next"] += 1
            batch["active"] += 1
        if batch["active"] == 0:
            outputs = {"results": batch["results"], "passed": all(item is not None and item.get("passed", True) for item in batch["results"])}
            result = ContainerExecutionResult(metadata={}, steps=0, node_run_result=ContainerNodeRunResult(
                status=WorkflowNodeExecutionStatus.FAILED if batch["error"] else WorkflowNodeExecutionStatus.SUCCEEDED,
                outputs={k: build_container_value(v) for k, v in outputs.items()}, error=batch["error"] or ""))
            self.frames[ROOT_FRAME_ID].state.enqueue_ready_task(ResumeTask(invocation_id=invocation, result=result))
            del self.batches[invocation]

    def complete_frame_if_ready(self, frame):
        if not frame.scheduler.is_execution_complete():
            return
        invocation, index = self.indices.pop(frame.frame_id)
        batch = self.batches[invocation]
        error = self.errors.pop(frame.frame_id, None)
        if not error:
            validate(self.host.definitions[self.references[frame.frame_id]]["outputSchema"], frame.state.outputs, "CHILD_OUTPUT_SCHEMA")
            batch["results"][index] = frame.state.outputs.copy()
        else:
            batch["error"] = error
        batch["active"] -= 1
        self.host.invocations.finish(frame.frame_id, bool(error), frame.state.outputs)
        root = self.frames[ROOT_FRAME_ID].state
        root.pop_container_frame(frame.frame_id)
        self.frames.remove(frame.frame_id)
        self.references.pop(frame.frame_id)
        self.advance(invocation)


class Host:
    def __init__(self, snapshot, transport):
        self.transport = transport
        self.invocations = Invocations(transport)
        self.child_count = 0
        if not isinstance(snapshot, dict) or snapshot.get("schemaVersion") != 1:
            raise ProtocolError("INVALID_SNAPSHOT")
        self.definitions, self.profiles, self.root = snapshot["definitions"], snapshot["profiles"], snapshot["root"]
        if not 1 <= len(self.definitions) <= 128:
            raise ProtocolError("DEFINITION_LIMIT")
        self.validate_ref(self.root, ())

    def validate_ref(self, ref, ancestors):
        if ref in ancestors or len(ancestors) >= 8:
            raise ProtocolError("WORKFLOW_CYCLE_OR_DEPTH")
        if ref not in self.definitions:
            raise ProtocolError("WORKFLOW_VERSION_NOT_FOUND")
        definition = self.definitions[ref]
        validate_schema(definition["inputSchema"])
        validate_schema(definition["outputSchema"])
        nodes = definition["graph"]["nodes"]
        if not 1 <= len(nodes) <= 128:
            raise ProtocolError("NODE_LIMIT")
        for node in nodes:
            data = node["data"]
            if data["type"] not in NODE_TYPES:
                raise ProtocolError("NODE_NOT_ALLOWED")
            if data["type"] in {"hb.call", "hb.foreach"}:
                self.validate_ref(data["workflowRef"], ancestors + (ref,))
            elif data["type"] == "hb.action":
                validate_schema(data["outputSchema"])
                if data["action"] not in ACTIONS:
                    raise ProtocolError("ACTION_NOT_ALLOWED")
                profile = data.get("modelProfile")
                if profile is None and data["action"] in {"language", "detection", "browserCheck", "browserLogin"}:
                    browser_only = (data["action"] == "browserCheck" and model_free_browser_candidate(data)
                                    or data["action"] == "browserLogin" and "capability" not in data and model_free_login(nodes))
                    if "modelProfile" in data or not browser_only:
                        raise ProtocolError("MODEL_PROFILE_REQUIRED")
                if profile is not None and (profile not in self.profiles or self.profiles[profile]["capability"] != data.get("capability")):
                    raise ProtocolError("MODEL_CAPABILITY_MISMATCH")

    def reserve_child(self):
        self.child_count += 1
        if self.child_count > 256:
            raise ProtocolError("CHILD_EXECUTION_LIMIT")

    def graph(self, state, ref, scope="root"):
        definition = self.definitions[ref]["graph"]
        return Graph.init(graph_config=definition, node_factory=Factory(state, self, ref, definition, scope), root_node_id="start")


def execute(snapshot, inputs, transport):
    host = Host(snapshot, transport)
    definition = host.definitions[host.root]
    validate(definition["inputSchema"], inputs, "INPUT_SCHEMA")
    pool = VariablePool()
    for key, value in inputs.items():
        pool.add(["start", key], value)
    state = RuntimeState(variable_pool=pool, start_at=time.time(), workflow_id=transport.identity.run_id)
    host.invocations.start("root", host.root)
    engine = Engine(host.graph(state, host.root), state, workers=4,
                    container_handler_factories=[lambda frames: ChildHandler(frames, host), lambda frames: BatchHandler(frames, host)])
    transport.engine = engine
    terminal, error = None, None
    try:
        transport.check_running()
        for event in engine.run():
            kind = type(event).__name__
            terminal = {"GraphRunSucceededEvent": "SUCCEEDED", "GraphRunFailedEvent": "FAILED",
                "GraphRunAbortedEvent": "CANCELLED", "GraphRunPartialSucceededEvent": "FAILED"}.get(kind, terminal)
            transport.send("event", event=kind, nodeId=getattr(event, "node_id", None),
                           nodeRunId=getattr(event, "id", None), containerId=event.container_id)
            if time.monotonic() >= transport.deadline:
                transport.abort("TIMED_OUT")
    except Exception as exc:
        error = str(exc) if isinstance(exc, ProtocolError) else "GRAPH_EXECUTION_FAILED"
    error = transport.failure_code or error
    status = ("TIMED_OUT" if error == "TIMED_OUT" else "CANCELLED" if error == "CANCELLED" else
              "UNKNOWN" if error in {"MAIL_OUTCOME_UNKNOWN", "ACTION_OUTCOME_UNKNOWN"} else "FAILED" if error else terminal or "UNKNOWN")
    if status == "SUCCEEDED":
        validate(definition["outputSchema"], state.outputs, "OUTPUT_SCHEMA")
    host.invocations.finish("root", status != "SUCCEEDED", state.outputs)
    return {"status": status, "errorCode": error, "outputs": state.outputs}
