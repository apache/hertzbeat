#!/usr/bin/env bash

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

set -euo pipefail
cd "$(dirname "$0")/../.."

engine=${1:?Specify chromium or webkit}
case "$engine" in chromium|webkit) ;; *) echo 'Unsupported browser' >&2; exit 2 ;; esac

base=${HERTZBEAT_VISUAL_BASE_REVISION:-}
if [[ -z "$base" || "$base" == 0000000000000000000000000000000000000000 ]]; then
  base=$(git rev-parse --verify HEAD^)
fi
if [[ ! "$base" =~ ^[0-9a-f]{40}$ || "$base" == "$(git rev-parse HEAD)" ]] || ! git cat-file -e "$base^{commit}"; then
  echo 'An independent base commit is required for UI comparison' >&2
  exit 1
fi

scratch=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/hb-ui-XXXXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
export HERTZBEAT_VISUAL_BASELINES="$scratch/baselines"
echo "Comparing $engine against $base"
# The dashboard renderer imports this definition from outside web-app.
# Only use it when it is part of the revision being compared.
panel=hertzbeat-manager/src/main/resources/perses/panel-v1.json
paths=(web-app)
if git -C .. cat-file -e "$base:$panel" 2>/dev/null; then
  paths+=("$panel")
fi
git -C .. archive "$base" -- "${paths[@]}" | tar -x -C "$scratch"
(
  cd "$scratch/web-app"
  pnpm install --frozen-lockfile --prefer-offline
  pnpm exec vite build
)

# Only the independent build may write reference images. Both applications
# use this checkout's scenarios, fixtures and pinned Playwright runtime.
HERTZBEAT_VISUAL_DIST="$scratch/web-app/dist" HERTZBEAT_VISUAL_REVIEW=false \
  pnpm test:browser:preview --project="$engine" --update-snapshots=all --output "$scratch/results" --reporter=line
find "$HERTZBEAT_VISUAL_BASELINES" -type f -exec chmod a-w {} +
HERTZBEAT_VISUAL_REVIEW=true pnpm test:browser:preview --project="$engine"
changes=$(find .tmp/preview-results -name '*-diff.png' | wc -l)
if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
  echo "### $engine UI review against $base" >> "$GITHUB_STEP_SUMMARY"
  echo "$changes changed frames. Review the expected, actual and diff images in the browser artifact." >> "$GITHUB_STEP_SUMMARY"
fi
if (( changes > 0 )); then
  echo "::warning::$changes $engine frames changed. Inspect the browser artifact before approving."
fi
