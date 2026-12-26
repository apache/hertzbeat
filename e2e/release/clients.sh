#!/usr/bin/env bash

# Licensed to the Apache Software Foundation (ASF) under one
# or more contributor license agreements.  See the NOTICE file
# distributed with this work for additional information
# regarding copyright ownership.  The ASF licenses this file
# to you under the Apache License, Version 2.0 (the
# "License"); you may not use this file except in compliance
# with the License.  You may obtain a copy of the License at
#
#   http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing,
# software distributed under the License is distributed on an
# "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
# KIND, either express or implied.  See the License for the
# specific language governing permissions and limitations
# under the License.

set -euo pipefail
umask 077
work=$(realpath "$1")
base="$work/tools"

case "$2" in
  web)
    mkdir "$base/node"
    (
      cd "$base/node"
      printf '%s\n' '{"name":"sample","version":"1.0.0","private":true}' >package.json
      npm install --cache "$base/node-cache" --save-exact --ignore-scripts --no-fund --no-audit --registry=https://registry.npmjs.org \
        @opentelemetry/api@1.10.0 @opentelemetry/auto-instrumentations-node@0.84.1 express@5.3.0
      npm ls --depth=0
    )
    ;;
  application)
    (
      mkdir "$base/order"
      cd "$base/order"
      export GOPATH="$base/gopath" GOCACHE="$base/gocache"
      go mod init example.invalid/checkout
      go get go.opentelemetry.io/otel@v1.48.0 go.opentelemetry.io/otel/sdk@v1.48.0 \
          go.opentelemetry.io/otel/sdk/metric@v1.48.0 go.opentelemetry.io/otel/sdk/log@v1.48.0 \
          go.opentelemetry.io/contrib/exporters/autoexport@v0.73.0
      go mod download all
      go mod verify
      # Fill the compiler cache before the time-bounded receipt test.
      CGO_ENABLED=0 go build go.opentelemetry.io/contrib/exporters/autoexport
    )
    mv "$base/dotnet" "$base/dotnet-sdk"
    ;;
  php) bash e2e/release/php.sh "$work" ;;
  python)
    # No stable auto-instrumentation distribution. Compatibility evidence only.
    /usr/bin/python3.12 -m venv "$base/py-sdk"
    "$base/py-sdk/bin/python" -m pip install --require-hashes --only-binary=:all: -r e2e/release/python-preview.txt
    "$base/py-sdk/bin/python" -m pip check
    ;;
  cpp|elixir|ruby|rust|swift) bash e2e/release/sdks.sh "$work" "$2" ;;
  *) exit 2 ;;
esac
