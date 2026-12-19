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
(
set -euo pipefail
prefix="$HOME/.local/opentelemetry-cpp-1.30.0"
if [ -e "$prefix" ] || [ -L "$prefix" ]; then
  printf 'Install path already exists: %s\n' "$prefix" >&2
  exit 1
fi
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
git clone --depth 1 --branch v1.30.0 https://github.com/open-telemetry/opentelemetry-cpp.git "$work/src"
test "$(git -C "$work/src" rev-parse HEAD)" = c7b64ec660c1b6c65dff0932b3d1c3483bc6db64
git -C "$work/src" submodule update --init --depth 1 \
  third_party/opentelemetry-proto third_party/nlohmann-json third_party/ms-gsl
cmake -S "$work/src" -B "$work/build" -G Ninja -DCMAKE_CXX_STANDARD=17 \
  -DOTELCPP_WITH_STL=CXX17 -DCMAKE_INSTALL_PREFIX="$prefix" \
  -DOTELCPP_BUILD_TESTING=OFF -DOTELCPP_WITH_EXAMPLES=OFF \
  -DOTELCPP_WITH_FUNC_TESTS=OFF -DOTELCPP_WITH_BENCHMARK=OFF \
  -DOTELCPP_WITH_OTLP_GRPC=OFF -DOTELCPP_WITH_OTLP_HTTP=ON \
  -DOTELCPP_WITH_OTLP_HTTP_COMPRESSION=OFF -DCMAKE_BUILD_TYPE=Release
cmake --build "$work/build" --parallel 3
cmake --install "$work/build"
)
