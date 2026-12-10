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

"""Engine-owned invocation identities, never derived from workflow inputs."""
from uuid import uuid4


class Invocations:
    def __init__(self, transport):
        self.transport = transport
        self.scopes = {}

    def start(self, scope, reference, parent_scope=None, caller_node="", call_type="root"):
        parent = self.scopes[parent_scope] if parent_scope is not None else None
        identity = {"invocationId": uuid4().hex,
                    "parentInvocationId": parent["invocationId"] if parent else "",
                    "executionScopeId": scope, "workflowRef": reference,
                    "callerNodeId": caller_node, "callType": call_type}
        self.scopes[scope] = identity
        self.transport.send("invocation", **identity, state="STARTED")

    def action_identity(self, scope):
        return {key: self.scopes[scope][key] for key in
                ("invocationId", "parentInvocationId", "executionScopeId")}

    def finish(self, scope, failed=False, outputs=None):
        passed = (outputs or {}).get("passed")
        self.transport.send("invocation", **self.scopes[scope], state="FAILED" if failed else "COMPLETED",
                            outcome="FAILED" if failed else "PASSED" if passed is True else
                            "BUSINESS_FAILED" if passed is False else "NOT_RECORDED")
