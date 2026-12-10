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

"""Run one frozen graph over local stdin/stdout; no credentials or model client."""
import logging
import sys

from hertzbeat_inspection.protocol import Envelope, ProtocolError, read_frame
from hertzbeat_inspection.transport import Transport


def main():
    transport = None
    try:
        incoming = sys.stdin.buffer.raw
        request = read_frame(incoming)
        identity = Envelope(request.get("runId"), request.get("nonce"))
        identity.accept(request)
        timeout = request.get("timeoutMs")
        if request.get("type") != "execute" or type(timeout) is not int or not 100 <= timeout <= 3_600_000:
            raise ProtocolError("INVALID_EXECUTE_REQUEST")
        transport = Transport(identity, incoming, sys.stdout.buffer, timeout)
        # Graphon exception logs can include node data. Return bounded codes through IPC instead.
        logging.disable(logging.CRITICAL)
        from hertzbeat_inspection.engine import execute
        transport.start_reader()
        result = execute(request.get("snapshot"), request.get("inputs"), transport)
        transport.closed.set()
        transport.send("result", **result)
        return 0
    except Exception as exc:
        if transport is not None:
            transport.closed.set()
            code = str(exc) if isinstance(exc, ProtocolError) else "GRAPH_WORKER_FAILURE"
            transport.send("result", status="FAILED", errorCode=code, outputs={})
        return 1


if __name__ == "__main__":
    # A daemon input reader may be blocked on stdin after the terminal frame.
    # The host closes stdin and waits for exit before accepting completion.
    raise SystemExit(main())
