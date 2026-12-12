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

"""Pure regression for published graph inputs; invokes the production validator."""
import pytest

from hertzbeat_inspection.engine import validate
from hertzbeat_inspection.protocol import ProtocolError


# Exact two-required-field contract confirmed for the immutable published workflow.
# Deliberately not inferred from candidate scheduler helpers or mocked validation.
INPUT_SCHEMA = {
    "type": "object",
    "properties": {"_passed": {"type": "boolean"}, "_artifactRef": {"type": "string"}},
    "required": ["_passed", "_artifactRef"],
    "additionalProperties": False,
}


def test_published_defaults_pass_actual_validator():
    assert validate(INPUT_SCHEMA, {"_passed": True, "_artifactRef": ""}, "INPUT_SCHEMA") is None


@pytest.mark.parametrize("inputs", [
    {},
    {"_passed": True},
    {"_artifactRef": ""},
    {"_passed": True, "_artifactRef": "", "extra": True},
    {"_passed": "true", "_artifactRef": ""},
    {"_passed": 1, "_artifactRef": ""},
    {"_passed": True, "_artifactRef": None},
    {"_passed": True, "_artifactRef": 0},
])
def test_invalid_schedule_inputs_fail_actual_validator(inputs):
    with pytest.raises(ProtocolError) as caught:
        validate(INPUT_SCHEMA, inputs, "INPUT_SCHEMA")
    assert str(caught.value) == "INPUT_SCHEMA"

def test_tuple_items_use_the_same_schema_vocabulary_as_single_items():
    from hertzbeat_inspection.engine import validate_schema

    validate_schema({"type": "array", "items": [{"type": "integer"}, {"type": "string"}]})
    with pytest.raises(ProtocolError, match="UNSUPPORTED_IO_SCHEMA"):
        validate_schema({"type": "array", "items": [{"type": "string", "title": "Label"}]})
