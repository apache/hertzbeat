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

repo_root=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
runtime_dir="$repo_root/hertzbeat-otel-runtime"

required_files="
$runtime_dir/go.mod
$runtime_dir/go.sum
$runtime_dir/ddsubmissionextension/extension.go
$runtime_dir/builder-config.yaml
$runtime_dir/config/collector-config.test.yaml
$runtime_dir/runtime-manifest.json
$runtime_dir/Makefile
$runtime_dir/README.md
"

for required_file in $required_files; do
  if [ ! -f "$required_file" ]; then
    echo "missing Hybrid Collector runtime file: $required_file" >&2
    exit 1
  fi
done

if ! grep -Fqx 'go 1.27.5' "$runtime_dir/go.mod" \
    || ! grep -Fq 'export GOTOOLCHAIN := go$(GO_VERSION)' "$runtime_dir/Makefile"; then
  echo "runtime builds must select the reviewed Go 1.27.5 toolchain" >&2
  exit 1
fi

# Collector components use different version lines as they reach stability.
if ! grep -Fqx 'OCB_VERSION ?= v0.167.0' "$runtime_dir/Makefile" \
    || ! grep -Fqx '  - gomod: go.opentelemetry.io/collector/receiver/otlpreceiver v1.73.0' "$runtime_dir/builder-config.yaml" \
    || ! grep -Fqx '  "otelCoreVersion": "0.167.0",' "$runtime_dir/runtime-manifest.json" \
    || ! grep -Fqx '  "otelContribVersion": "0.167.0",' "$runtime_dir/runtime-manifest.json"; then
  echo "runtime manifest, builder and OTLP receiver must use their reviewed Collector release tags" >&2
  exit 1
fi

if command -v sha256sum >/dev/null 2>&1; then
  inventory=$(sha256sum "$runtime_dir/builder-config.yaml" | cut -d' ' -f1)
else
  inventory=$(shasum -a 256 "$runtime_dir/builder-config.yaml" | cut -d' ' -f1)
fi
if ! grep -Fq "\"componentInventorySha256\": \"$inventory\"" "$runtime_dir/runtime-manifest.json"; then
  echo "componentInventorySha256 must match builder-config.yaml" >&2
  exit 1
fi

if grep -R "hertzbeat-collector-go" "$runtime_dir" >/dev/null 2>&1; then
  echo "the new runtime must not reference the retired hertzbeat-collector-go project" >&2
  exit 1
fi

for component in hostmetricsreceiver prometheusreceiver filelogreceiver otlpreceiver datadogreceiver \
    memorylimiterprocessor resourcedetectionprocessor resourceprocessor \
    attributesprocessor filterprocessor batchprocessor otlphttpexporter \
    healthcheckextension filestorage bearertokenauthextension ddsubmissionextension; do
  if ! grep -q "$component" "$runtime_dir/builder-config.yaml"; then
    echo "missing required Phase 0 component: $component" >&2
    exit 1
  fi
done

if ! grep -Fq -- '- golang.org/x/text => golang.org/x/text v0.44.0' \
    "$runtime_dir/builder-config.yaml"; then
  echo "the Runtime must pin golang.org/x/text to the reviewed security baseline" >&2
  exit 1
fi
if ! grep -Fqx '  - google.golang.org/grpc => google.golang.org/grpc v1.85.0' \
    "$runtime_dir/builder-config.yaml"; then
  echo "generated runtime must constrain google.golang.org/grpc to v1.85.0" >&2
  exit 1
fi
if ! grep -Fqx '  - golang.org/x/net => golang.org/x/net v0.64.0' \
    "$runtime_dir/builder-config.yaml"; then
  echo "generated runtime must constrain golang.org/x/net to v0.64.0" >&2
  exit 1
fi

for pipeline_component in hostmetrics prometheus filelog otlp datadog memory_limiter resource_detection \
    resource attributes filter batch otlphttp health_check file_storage ddsubmission sending_queue queue_size traces; do
  if ! grep -q "$pipeline_component" "$runtime_dir/config/collector-config.test.yaml"; then
    echo "missing required Phase 0 pipeline configuration: $pipeline_component" >&2
    exit 1
  fi
done

echo "Hybrid Collector runtime layout contract passed"
