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
mkdir "$base/ext"

compile() {
  local name=$1 file=$2
  local build="$base/ext/$name"
  mkdir "$build"
  (
    cd "$build"
    tar -xzf "$base/downloads/$file" --strip-components=1 "$name"
    export CFLAGS='-O0 -g0' CXXFLAGS='-O0 -g0'
    phpize8.3
    ./configure --with-php-config=/usr/bin/php-config8.3
    make -j3 >"$build/build.log"
    # Drop debug sections from the locally compiled extension and avoid
    # retaining a second copy of the compiler output during the browser run.
    for library in modules/*.so; do
      strip --strip-debug "$library" -o "$base/ext/$(basename "$library")"
    done
    make clean >"$build/clean.log"
  )
}

compile opentelemetry-1.5.0 php-extension
compile grpc-1.86.1 grpc-extension

# Keep the CLI and its extension search path private. Only the INI copied in
# the browser enables instrumentation during the live run.
mkdir -p "$base/bin"
ln -s /usr/bin/php8.3 "$base/bin/php"
for file in "$(php-config8.3 --extension-dir)"/*.so; do
  if [[ ! -e "$base/ext/${file##*/}" ]]; then ln -s "$file" "$base/ext/"; fi
done

# Both samples are applications with an existing composer.json. Keep all
# plugin decisions scoped to this disposable project, never the runner user.
for wire in http grpc; do
  if [[ "$wire" == http ]]; then
    project="$base"
    transport=()
    ext=""
  else
    project="$base/grpc"
    transport=(open-telemetry/transport-grpc:1.4.0 grpc/grpc:1.86.1)
    ext=" -d extension=$base/ext/grpc.so"
  fi
  mkdir -p "$project/php/bin" "$project/laravel"
  cat > "$project/php/bin/php" <<EOF
#!/bin/bash
exec /usr/bin/php8.3 -d extension="$base/ext/opentelemetry.so"$ext "\$@"
EOF
  chmod 700 "$project/php/bin/php"
  for name in php laravel; do
    (
      cd "$project/$name"
      export COMPOSER_HOME="$PWD/.composer" COMPOSER_NO_INTERACTION=1
      composer=("$project/php/bin/php" "$base/downloads/composer" --no-scripts)
      if [[ "$name" == php ]]; then
        framework='"guzzlehttp/guzzle":"8.8.1"'
        auto=opentelemetry-auto-psr18:1.5.0
      else
        framework='"laravel/framework":"13.48.0"'
        auto=opentelemetry-auto-laravel:1.12.0
      fi
      printf '{"name":"sample/checkout","version":"1.0.0","require":{"php":"^8.3",%s},"config":{"allow-plugins":{"php-http/discovery":false}}}\n' "$framework" >composer.json
      "${composer[@]}" config --no-plugins allow-plugins.tbachert/spi true
      "${composer[@]}" require open-telemetry/sdk:1.19.0 open-telemetry/exporter-otlp:1.7.0 \
          "open-telemetry/$auto" "${transport[@]}" --no-progress --prefer-dist
      "${composer[@]}" check-platform-reqs
    )
  done
done
