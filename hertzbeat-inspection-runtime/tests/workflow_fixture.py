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

"""Public synthetic input; no credentials, navigation or model calls."""


def snapshot():
    return {"schemaVersion": 1, "root": "inspection@1", "profiles": {"vision@1": {"capability": "VISION", "revision": 1}},
        "definitions": {"inspection@1": {
            "inputSchema": {"type": "object", "properties": {"score": {"type": "integer"}}, "required": ["score"], "additionalProperties": False},
            "outputSchema": {"type": "object", "properties": {"passed": {"type": "boolean"}}, "required": ["passed"], "additionalProperties": False},
            "graph": {"nodes": [
                {"id": "start", "data": {"type": "start", "variables": []}},
                {"id": "inspect", "data": {"type": "hb.action", "action": "browserCheck", "modelProfile": "vision@1", "capability": "VISION", "inputs": {"score": ["start", "score"]},
                    "outputSchema": {"type": "object", "properties": {"passed": {"type": "boolean"}}, "required": ["passed"], "additionalProperties": False}}},
                {"id": "end", "data": {"type": "end", "outputs": [{"variable": "passed", "value_selector": ["inspect", "passed"]}]}},
            ], "edges": [{"source": "start", "target": "inspect"}, {"source": "inspect", "target": "end"}]}}}}
