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
exec "${HERTZBEAT_BROWSER_EGRESS_SETPRIV:?}" --no-new-privs --pdeathsig KILL \
  "${HERTZBEAT_BROWSER_EGRESS_UNSHARE:?}" --user --map-current-user --mount --pid --fork \
  --kill-child=KILL --mount-proc --propagation private --keep-caps \
  "$HERTZBEAT_BROWSER_EGRESS_SETPRIV" --bounding-set=-all --inh-caps=-all --ambient-caps=-all --no-new-privs \
  "${HERTZBEAT_BROWSER_EGRESS_NODE:?}" "${0%/*}/../src/browser-egress-launcher.mjs" "$@"
