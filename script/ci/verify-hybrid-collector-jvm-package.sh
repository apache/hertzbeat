#!/bin/sh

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

repo_root=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)

if [ "$#" -ne 2 ]; then
  echo "usage: $0 <jvm-archive> <platform>" >&2
  exit 2
fi

archive=$1
platform=$2
extract_dir=$(mktemp -d)
trap 'chmod -R u+w "$extract_dir" 2>/dev/null || true; rm -rf "$extract_dir"' EXIT HUP INT TERM

python3 "$repo_root/script/ci/verify-hybrid-collector-release-content.py" --jvm "$archive"

case "$archive" in
  *.zip) unzip -q "$archive" -d "$extract_dir" ;;
  *.tar.gz) tar -xzf "$archive" -C "$extract_dir" ;;
  *) echo "unsupported JVM archive: $archive" >&2; exit 2 ;;
esac

roots=$(find "$extract_dir" -mindepth 1 -maxdepth 1 -type d -print)
if [ "$(printf '%s\n' "$roots" | sed '/^$/d' | wc -l | tr -d ' ')" -ne 1 ]; then
  echo "JVM archive must contain exactly one root directory" >&2
  exit 1
fi
root=$roots

for required in config/application.yml README.md LICENSE NOTICE; do
  if [ ! -f "$root/$required" ]; then
    echo "JVM archive is missing root file: $required" >&2
    exit 1
  fi
done
root_jars=$(find "$root" -mindepth 1 -maxdepth 1 -type f -iname '*.jar' -print)
if [ "$(printf '%s\n' "$root_jars" | sed '/^$/d' | wc -l | tr -d ' ')" -ne 1 ]; then
  echo "JVM archive must contain exactly one root JAR" >&2
  exit 1
fi
application_jars=$(find "$root" -mindepth 1 -maxdepth 1 -type f \
  -name 'apache-hertzbeat-collector-*.jar' ! -name 'apache-hertzbeat-collector-native-*.jar' -print)
if [ "$(printf '%s\n' "$application_jars" | sed '/^$/d' | wc -l | tr -d ' ')" -ne 1 ]; then
  echo "JVM archive must contain exactly one Collector application jar" >&2
  exit 1
fi

python3 "$repo_root/script/ci/verify-hybrid-collector-jvm-runtime-assets.py" "$root" "$platform"

case "$platform" in
  windows-*)
    startup=$root/bin/startup.bat
    if [ ! -f "$startup" ] || [ ! -f "$root/bin/shutdown.bat" ]; then
      echo "JVM archive is missing its Windows startup or shutdown launcher" >&2
      exit 1
    fi
    if ! python3 - "$startup" <<'PY'
import pathlib
import sys

expected = r"set CLASSPATH=%DEPLOY_DIR%\%JAR_NAME%;%LIB_PATH%\*;%EXT_LIB_PATH%\*"
lines = pathlib.Path(sys.argv[1]).read_text(encoding="utf-8").splitlines()
sys.exit(0 if expected in lines else 1)
PY
    then
      echo "JVM Windows startup launcher must include root, lib\\*, and ext-lib\\* in its classpath" >&2
      exit 1
    fi
    ;;
  *)
    startup=$root/bin/startup.sh
    shutdown=$root/bin/shutdown.sh
    if [ ! -f "$startup" ] || [ ! -f "$shutdown" ]; then
      echo "JVM archive is missing its startup or shutdown launcher" >&2
      exit 1
    fi
    if [ ! -s "$root/bin/collector-process.sh" ] || [ ! -r "$root/bin/collector-process.sh" ]; then
      echo "JVM archive requires a readable bin/collector-process.sh" >&2
      exit 1
    fi
    if [ ! -x "$startup" ] || [ ! -x "$shutdown" ]; then
      echo "JVM startup and shutdown launchers must be executable" >&2
      exit 1
    fi
    if ! grep -Fqx 'CLASSPATH="$DEPLOY_DIR/$JAR_NAME:$LIB_PATH/*:$EXT_LIB_PATH/*"' "$startup"; then
      echo "JVM startup launcher must include root, lib/*, and ext-lib/* in its classpath" >&2
      exit 1
    fi
    if ! python3 - "$shutdown" <<'PY'
import pathlib
import re
import sys

source = pathlib.Path(sys.argv[1]).read_text(encoding="utf-8")
required = (
    'SHUTDOWN_TIMEOUT_SECONDS="${SHUTDOWN_TIMEOUT_SECONDS:-30}"',
    "APPLICATION_PIDS=()",
    "MANAGED_PIDS=()",
    "TARGET_PIDS=()",
    "capture_descendants",
    'kill -TERM "$pid"',
    "deadline=$((SECONDS + SHUTDOWN_TIMEOUT_SECONDS))",
    "while (( SECONDS < deadline ))",
    'kill -KILL "$pid"',
    "exit 1",
)
term_index = source.find('kill -TERM "$pid"')
kill_index = source.find('kill -KILL "$pid"')
valid = (
    all(fragment in source for fragment in required)
    and not re.search(r"\bkill\s+-9(?:\s|$)", source)
    and 0 <= term_index < kill_index
)
sys.exit(0 if valid else 1)
PY
    then
      echo "JVM Unix shutdown launcher must use graceful bounded shutdown and clean up captured managed children" >&2
      exit 1
    fi
    ;;
esac

echo "Hybrid Collector JVM package contract passed for $platform"
