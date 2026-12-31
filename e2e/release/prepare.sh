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

# Prepare dependencies outside the test namespace. No login or test secrets exist yet.
set -euo pipefail
umask 077
work=$(realpath "$1")
arch=$2
sha=$3
group=$4
export GOTOOLCHAIN=local
base="$work/tools"
export PATH="$base/go/bin:$PATH"
packages=(net-tools python3-venv)
case "$group" in
  critical|negative|ui-guides|ui-signals|ui-alerts|ui-settings|ui-collector|external|logs|application|web|python) ;;
  relay) packages+=(rsyslog) ;;
  php) packages+=(build-essential g++ zlib1g-dev php8.3-bcmath php8.3-cli php8.3-dev php8.3-curl php8.3-mbstring php8.3-xml unzip) ;;
  ruby) packages+=(libyaml-0-2) ;;
  rust) packages+=(build-essential pkg-config libssl-dev) ;;
  elixir) packages+=(libtinfo6 libsctp1) ;;
  cpp) packages+=(libprotobuf-dev protobuf-compiler libcurl4-openssl-dev nlohmann-json3-dev cmake ninja-build g++) ;;
  swift) packages+=(libcurl4-openssl-dev libedit2 libxml2-dev libz3-dev libsqlite3-dev clang) ;;
  *) echo 'Unknown Linux telemetry group' >&2; exit 2 ;;
esac
python3 -B e2e/release/versions.py "$arch" "$sha" "$work/proof/source.json"
python3 -B e2e/release/assets.py "$work" "$arch" "$group"
python3 -B e2e/release/package.py verify "$work" "$arch" "$sha"
(
  cd web-app
  pnpm install --frozen-lockfile
  pnpm exec playwright install --with-deps --only-shell chromium
)
sudo -n /usr/bin/apt-get install -y --no-install-recommends "${packages[@]}"
/usr/bin/python3.12 -m venv "$work/python"
"$work/python/bin/python" -m pip install --only-binary=:all: --require-hashes -r e2e/release/requirements.txt
"$work/python/bin/python" -m pip check
mkdir "$base/bin"
case "$group" in
  critical|external)
    # Prime only module and compiler caches. Each empty project must install its own sender.
    export GOPATH="$base/gopath" GOCACHE="$base/gocache"
    GOBIN="$base/prefetch" go install github.com/open-telemetry/opentelemetry-collector-contrib/cmd/telemetrygen@v0.167.0
    rm -- "$base/prefetch/telemetrygen"
    ;;
  relay)
    cat >"$base/bin/fluent-bit" <<'SH'
#!/usr/bin/env bash
set -eu
root=$(realpath "$(dirname "$0")/..")
export LD_LIBRARY_PATH="$root/libpq5/usr/lib/aarch64-linux-gnu"
exec "$root/fluent-bit/opt/fluent-bit/bin/fluent-bit" "$@"
SH
    cat >"$base/bin/fluentd" <<'SH'
#!/usr/bin/env bash
set -eu
root=$(realpath "$(dirname "$0")/../fluentd/opt/fluent")
export LD_LIBRARY_PATH="$root/lib" RUBYLIB="$root/lib/ruby/3.4.0:$root/lib/ruby/3.4.0/aarch64-linux"
export GEM_HOME="$root/lib/ruby/gems/3.4.0" GEM_PATH="$root/lib/ruby/gems/3.4.0"
exec "$root/bin/ruby" "$root/bin/fluentd" "$@"
SH
    chmod 700 "$base/bin/fluent-bit" "$base/bin/fluentd"
    ;;
  negative|ui-guides|ui-signals|ui-alerts|ui-settings|ui-collector|logs) ;;
  *) bash e2e/release/clients.sh "$work" "$group" ;;
esac
