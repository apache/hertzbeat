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

# Use the same patched toolchain locally and in setup-go's go-version-file.
GO_VERSION := $(shell sed -n 's/^go //p' go.mod)
export GOTOOLCHAIN := go$(GO_VERSION)

OCB_VERSION ?= v0.165.0
RUNTIME_BINARY := _build/otelcol-hertzbeat/hertzbeat-otel-runtime
RUNTIME_SOURCE := _build/otelcol-hertzbeat
TEST_CONFIG := config/collector-config.test.yaml
PLATFORMS := macos-arm64 macos-amd64 linux-arm64 linux-amd64 windows-amd64
GO_BUILD_TAGS := remove_all_sd
GO_LDFLAGS := -s -w
# go-licenses does not recognize this module's shortened Apache-2.0 text, so the
# license target verifies the upstream file explicitly before excluding it.
GO_FQDN_MODULE := github.com/Showmax/go-fqdn

.PHONY: build build-platforms clean license-check release-assets validate

build:
	mkdir -p _build
	go run go.opentelemetry.io/collector/cmd/builder@$(OCB_VERSION) --config builder-config.yaml

build-platforms: build
	mkdir -p $(addprefix dist/,$(PLATFORMS))
	cd $(RUNTIME_SOURCE) && CGO_ENABLED=0 GOOS=darwin GOARCH=arm64 GOFLAGS="-tags=$(GO_BUILD_TAGS)" go build -trimpath -ldflags="$(GO_LDFLAGS)" \
		-o ../../dist/macos-arm64/hertzbeat-otel-runtime .
	cd $(RUNTIME_SOURCE) && CGO_ENABLED=0 GOOS=darwin GOARCH=amd64 GOFLAGS="-tags=$(GO_BUILD_TAGS)" go build -trimpath -ldflags="$(GO_LDFLAGS)" \
		-o ../../dist/macos-amd64/hertzbeat-otel-runtime .
	cd $(RUNTIME_SOURCE) && CGO_ENABLED=0 GOOS=linux GOARCH=arm64 GOFLAGS="-tags=$(GO_BUILD_TAGS)" go build -trimpath -ldflags="$(GO_LDFLAGS)" \
		-o ../../dist/linux-arm64/hertzbeat-otel-runtime .
	cd $(RUNTIME_SOURCE) && CGO_ENABLED=0 GOOS=linux GOARCH=amd64 GOFLAGS="-tags=$(GO_BUILD_TAGS)" go build -trimpath -ldflags="$(GO_LDFLAGS)" \
		-o ../../dist/linux-amd64/hertzbeat-otel-runtime .
	cd $(RUNTIME_SOURCE) && CGO_ENABLED=0 GOOS=windows GOARCH=amd64 GOFLAGS="-tags=$(GO_BUILD_TAGS)" go build -trimpath -ldflags="$(GO_LDFLAGS)" \
		-o ../../dist/windows-amd64/hertzbeat-otel-runtime.exe .
	for platform in $(PLATFORMS); do cp runtime-manifest.json dist/$$platform/; done

license-check: build
	cd $(RUNTIME_SOURCE) && fqdn_dir=$$(go list -m -f '{{.Dir}}' $(GO_FQDN_MODULE)) && \
		test -f "$$fqdn_dir/LICENSE" && \
		grep -Fq 'Licensed under the Apache License, Version 2.0' "$$fqdn_dir/LICENSE"
	cd $(RUNTIME_SOURCE) && GOFLAGS="-tags=$(GO_BUILD_TAGS)" \
		go run github.com/google/go-licenses/v2@v2.0.1 check . \
		--ignore github.com/apache/hertzbeat \
		--ignore $(GO_FQDN_MODULE)

release-assets: build-platforms
	../script/ci/generate-hybrid-collector-release-assets.sh

validate: build
	go test ./ddsubmissionextension
	go test ./config/log-sources
	mkdir -p _build/validation-storage
	touch _build/validation.log
	HERTZBEAT_COLLECTOR_ID=phase0-test \
	HERTZBEAT_WORKSPACE_ID=default \
	HERTZBEAT_OTLP_HTTP_ENDPOINT=http://127.0.0.1:1157/api/otlp \
	HERTZBEAT_OTLP_TOKEN=phase0-test-token \
	HERTZBEAT_OTEL_HEALTH_PORT=13133 \
	HERTZBEAT_OTEL_TEST_LOG=$$(pwd)/_build/validation.log \
	HERTZBEAT_OTEL_FILE_STORAGE_DIR=$$(pwd)/_build/validation-storage \
	$(RUNTIME_BINARY) validate --config $(TEST_CONFIG)

clean:
	rm -rf _build dist
