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

"""Bounded, identity-bound local stdio protocol. Credentials stay in the host."""
import json
import re
from dataclasses import dataclass

MAX_FRAME_BYTES = 1_048_576


class ProtocolError(RuntimeError):
    """A safe protocol code, never an unfiltered exception message."""


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ProtocolError("INVALID_FRAME")
        result[key] = value
    return result


def read_frame(stream):
    line = stream.readline(MAX_FRAME_BYTES + 1)
    if not line:
        raise ProtocolError("HOST_DISCONNECTED")
    if len(line) > MAX_FRAME_BYTES:
        raise ProtocolError("FRAME_TOO_LARGE")
    try:
        frame = json.loads(line, object_pairs_hook=unique_object,
                           parse_constant=lambda value: (_ for _ in ()).throw(ValueError()))
        if not isinstance(frame, dict):
            raise ValueError()
        return frame
    except (ValueError, UnicodeError, RecursionError) as exc:
        raise ProtocolError("INVALID_FRAME") from exc


def encode_frame(frame):
    payload = json.dumps(frame, ensure_ascii=True, allow_nan=False, separators=(",", ":")).encode() + b"\n"
    if len(payload) > MAX_FRAME_BYTES:
        raise ProtocolError("FRAME_TOO_LARGE")
    return payload


@dataclass(frozen=True)
class Envelope:
    run_id: str
    nonce: str

    def __post_init__(self):
        if not all(isinstance(value, str) and re.fullmatch(r"[A-Za-z0-9_-]{1,128}", value)
                   for value in (self.run_id, self.nonce)):
            raise ProtocolError("INVALID_IDENTITY")

    def accept(self, frame):
        if type(frame.get("protocolVersion")) is not int or frame["protocolVersion"] != 1:
            raise ProtocolError("PROTOCOL_VERSION_MISMATCH")
        if frame.get("runId") != self.run_id or frame.get("nonce") != self.nonce:
            raise ProtocolError("IDENTITY_MISMATCH")
        return frame

    def wrap(self, kind, **payload):
        return {"protocolVersion": 1, "runId": self.run_id, "nonce": self.nonce, "type": kind, **payload}
