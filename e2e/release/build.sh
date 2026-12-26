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

# Run from a fresh checkout. Keep the regular release verification and SBOM checks.
set -euo pipefail
umask 077
work=$(realpath "$1")
arch=$2
sha=$3
module=hertzbeat-collector/hertzbeat-collector-collector
runtime=hertzbeat-otel-runtime
target=linux-$arch

for path in "$runtime/_build" "$runtime/dist" dist "jdk/$target" web-app/dist; do
  test ! -e "$path"
done
test -z "$(git status --porcelain --untracked-files=no)"
mkdir -p "$work/proof" "$work/output"
python3 -B e2e/release/versions.py "$arch" "$sha" "$work/proof/source.json"
python3 -B e2e/release/assets.py "$work" "$arch" build
export JAVA_HOME="$work/tools/jdk" GOTOOLCHAIN=local
export PATH="$work/tools/go/bin:$JAVA_HOME/bin:$PATH"
test "$(go env GOARCH)" = "$arch"
go version
java -version
(
  cd web-app
  test "$(pnpm --version)" = 10.9.0
  pnpm install --frozen-lockfile
  pnpm exec vitest run --maxWorkers=2 src/features/instrumentation
  pnpm build
)

./mvnw -B -ntp -pl "hertzbeat-startup,$module" -am \
  -Dsurefire.failIfNoSpecifiedTests=false \
  -Dtest='*Instrumentation*Test,*GuideAdapterTest,*GuideSetup*Test' install
./mvnw -B -ntp -pl hertzbeat-startup -Prelease -DskipTests \
  prepare-package jar:jar assembly:single@make-zip
make -C "$runtime" validate
mkdir -p "$runtime/dist/$target" jdk
(
  cd "$runtime/_build/otelcol-hertzbeat"
  go mod verify
  CGO_ENABLED=0 go build -buildvcs=true -tags=remove_all_sd -trimpath -ldflags='-s -w' \
    -o "../../dist/$target/hertzbeat-otel-runtime" .
)
cp "$runtime/runtime-manifest.json" "$runtime/dist/$target/"
./script/ci/generate-hybrid-collector-release-assets.sh "$target"
# Temurin uses relative symlinks for shared license files. Preserve their
# content while meeting the existing no-links release archive contract.
cp -aL "$work/tools/jre" "jdk/$target"
./mvnw -B -ntp -pl "$module" -Pruntime -DskipTests \
  prepare-package jar:jar "assembly:single@make-$target"
set -- dist/apache-hertzbeat-collector-*-bin-linux_"$arch".tar.gz
test "$#" -eq 1
test -s "$1"
sh ./script/ci/verify-hybrid-collector-jvm-package.sh "$1" "$target"
git diff --exit-code HEAD -- .
python3 -B e2e/release/package.py build "$work" "$arch" "$sha"
