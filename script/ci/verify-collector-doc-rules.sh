#!/usr/bin/env sh

# Licensed to the Apache Software Foundation (ASF) under one
# or more contributor license agreements.  See the NOTICE file
# distributed with this work for additional information
# regarding copyright ownership.  The ASF licenses this file
# to you under the Apache License, Version 2.0 (the
# "License"); you may not use this file except in compliance
# with the License.  You may obtain a copy of the License at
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
cd "$repo_root"

shipped=hertzbeat-startup/src/main/resources/sureness.yml

rules() {
  grep -F '/api/collector' "$1" || true
}

expected=$(rules "$shipped")
if [ -z "$expected" ]; then
  echo "no Collector access rules found in $shipped" >&2
  exit 1
fi

failed=0
for doc in home/docs/start/account-modify.md \
  home/i18n/zh-cn/docusaurus-plugin-content-docs/current/start/account-modify.md; do
  if [ "$(rules "$doc")" != "$expected" ]; then
    echo "$doc: lines mentioning /api/collector must equal those in $shipped, in the same order" >&2
    failed=1
  fi
done
if [ "$failed" -ne 0 ]; then
  exit 1
fi

echo "Collector documentation rules match the shipped config"
