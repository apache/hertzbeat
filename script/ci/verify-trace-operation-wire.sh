#!/usr/bin/env sh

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

set -eu


cd "$(dirname "$0")/../.."
export HB_TRACE_JAVA
HB_TRACE_JAVA=$(command -v java)
export HB_TRACE_JAVA_CP_FILE
HB_TRACE_JAVA_CP_FILE=$(mktemp "${TMPDIR:-/tmp}/hb-trace-classpath.XXXXXX")
trap 'rm -f "$HB_TRACE_JAVA_CP_FILE"' EXIT
./mvnw -B -ntp -pl hertzbeat-manager -am \
    -Dtest=TraceOperationSecurityChainHttpTest -Dsurefire.failIfNoSpecifiedTests=false test

# Use the classpath of the reactor test. A separately installed manager can have a different contract.
python3 - "$HB_TRACE_JAVA_CP_FILE" <<'PY'
import sys
from pathlib import Path
from xml.etree import ElementTree

reports = Path('hertzbeat-manager/target/surefire-reports')
report, = reports.glob('TEST-*.TraceOperationSecurityChainHttpTest.xml')
suite = ElementTree.parse(report).getroot()
if int(suite.attrib['tests']) <= int(suite.attrib['skipped']):
    raise SystemExit('No HTTP security tests ran')
classpath = suite.find("./properties/property[@name='java.class.path']")
Path(sys.argv[1]).write_text(classpath.attrib['value'], encoding='utf-8')
PY

(
    cd web-app
    pnpm exec tsc -p tests/contracts/tsconfig.json --noEmit
    pnpm exec vitest run tests/contracts/trace-operation-wire.test.ts
)
