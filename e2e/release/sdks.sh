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
base=$(realpath "$1/tools")
sdk=$2
root="$base/$sdk"
mkdir -p "$root/home"
export HOME="$root/home" PATH="$root/bin:$PATH"
python3 -B e2e/release/sdk.py "$sdk" "$root/checkout"
examples="$PWD/hertzbeat-observability/src/main/resources/instrumentation/examples"
cd "$root/checkout"
case "$sdk" in
  ruby)
    # ruby-builder uses a hosted-toolcache shebang. Keep this install private.
    sed -i '1c#!/usr/bin/env ruby' "$root/bin/gem"
    mkdir "$root/gems"
    cp gems.sha256 "$root/gems/"
    cd "$root/gems"
    while read -r digest file; do
      curl --fail --silent --show-error --location --retry 3 --max-time 120 \
        "https://rubygems.org/gems/$file" --output "$file"
      echo "$digest  $file" | sha256sum --check -
    done <gems.sha256
    ;;
  rust)
    for part in rustc rust-std cargo; do
      unpack="$root/$part"
      mkdir "$unpack"
      tar xf "$base/downloads/$part" -C "$unpack" --strip-components=1
      "$unpack/install.sh" --prefix="$root" --disable-ldconfig
    done
    export CARGO_HOME="$root/deps" CARGO_TARGET_DIR="$root/target"
    export CARGO_PROFILE_DEV_DEBUG=0 CARGO_INCREMENTAL=0 CARGO_BUILD_JOBS=3
    cargo build --locked
    ;;
  elixir)
    export PATH="$base/otp/bin:$PATH" ERL_FLAGS='+S 2:2 +A 2' MIX_ENV=prod
    export HEX_CACERTS_PATH=/etc/ssl/certs/ca-certificates.crt
    (cd "$base/otp" && ./Install -minimal "$base/otp")
    mix local.hex 2.8.0 --force
    mix local.rebar --force
    echo "4df37f2f7570e0b5af15b5dcbad6b7a864202575d94e1d8663166c7643ee3a09  $HOME/.mix/elixir/1-20-otp-29/rebar3" | sha256sum -c -
    mix deps.get --check-locked
    ;;
  swift)
    export PATH="$root/usr/bin:$PATH" TMPDIR="$root/tmp"
    mkdir "$TMPDIR"
    swift package resolve --force-resolved-versions
    ;;
  cpp)
    bash "$examples/install-cpp.sh"
    ;;
  *) exit 2 ;;
esac
