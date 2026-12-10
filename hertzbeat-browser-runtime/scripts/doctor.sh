#!/bin/sh
# Licensed to the Apache Software Foundation (ASF) under one or more
# contributor license agreements. See the NOTICE file distributed with
# this work for additional information regarding copyright ownership.
# The ASF licenses this file to You under the Apache License, Version 2.0
# (the "License"); you may not use this file except in compliance with
# the License. You may obtain a copy of the License at
#
# http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.
set -eu
runtime_root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
runtime_node=${HERTZBEAT_BROWSER_NODE:-node}
fail() {
    printf '%s\n' "{\"protocolVersion\":2,\"status\":\"ERROR\",\"errorCode\":\"$1\"}"
    exit 1
}
[ "$#" -le 1 ] || fail INVALID_DOCTOR_ARGUMENT
runtime_version=$("$runtime_node" --version 2>/dev/null) || fail NODE_MISSING
case "$runtime_version" in v22.*) ;; *) fail NODE_VERSION_UNSUPPORTED ;; esac
if [ "$#" -eq 1 ]; then
    exec "$runtime_node" "--env-file=$1" "$runtime_root/src/worker.mjs" --probe
fi
exec "$runtime_node" "$runtime_root/src/worker.mjs" --probe
