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

"""One input reader and serialized output; node threads await typed host replies."""
import queue
import re
import threading
import time
import uuid

from .protocol import ProtocolError, encode_frame, read_frame


class Transport:
    def __init__(self, identity, incoming, outgoing, timeout_ms):
        self.identity, self.incoming, self.outgoing = identity, incoming, outgoing
        self.deadline = time.monotonic() + timeout_ms / 1000
        self.cancelled, self.closed = threading.Event(), threading.Event()
        self.output_lock, self.pending_lock = threading.Lock(), threading.Lock()
        self.pending, self.sequence = {}, 0
        self.failure_code, self.engine = None, None

    def send(self, kind, **payload):
        with self.output_lock:
            self.sequence += 1
            self.outgoing.write(encode_frame(self.identity.wrap(kind, seq=self.sequence, **payload)))
            self.outgoing.flush()

    def abort(self, code):
        self.failure_code = self.failure_code or code
        self.cancelled.set()
        if self.engine is not None:
            self.engine.request_abort(code)

    def start_reader(self):
        thread = threading.Thread(target=self.read_responses, name="inspection-host-input", daemon=True)
        thread.start()

    def read_responses(self):
        try:
            while not self.closed.is_set():
                frame = self.identity.accept(read_frame(self.incoming))
                if frame.get("type") == "cancel":
                    self.abort("CANCELLED")
                    return
                if frame.get("type") != "actionResult":
                    raise ProtocolError("UNEXPECTED_HOST_FRAME")
                with self.pending_lock:
                    pending = self.pending.pop(frame.get("requestId"), None)
                    if pending is None:
                        raise ProtocolError("UNEXPECTED_ACTION_RESULT")
                    pending.put_nowait(frame)
        except ProtocolError as exc:
            if not self.closed.is_set():
                self.abort(str(exc))

    def action(self, **request):
        response_queue = queue.Queue(maxsize=1)
        request_id = uuid.uuid4().hex
        with self.pending_lock:
            self.pending[request_id] = response_queue
        try:
            self.check_running()
            self.send("action", requestId=request_id, **request)
            while True:
                self.check_running()
                try:
                    response = response_queue.get(timeout=min(0.05, max(0.001, self.deadline - time.monotonic())))
                    break
                except queue.Empty:
                    continue
            if response.get("success") is not True:
                code = response.get("errorCode", "HOST_ACTION_FAILED")
                if not isinstance(code, str) or not re.fullmatch(r"[A-Z][A-Z0-9_]{0,79}", code):
                    code = "HOST_ACTION_FAILED"
                self.failure_code = self.failure_code or code
                raise ProtocolError(code)
            outputs = response.get("outputs")
            if not isinstance(outputs, dict):
                raise ProtocolError("INVALID_ACTION_OUTPUT")
            return outputs
        finally:
            with self.pending_lock:
                self.pending.pop(request_id, None)

    def check_running(self):
        if time.monotonic() >= self.deadline:
            self.abort("TIMED_OUT")
        if self.cancelled.is_set():
            raise ProtocolError(self.failure_code or "CANCELLED")
