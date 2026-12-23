/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License.  You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

function required(command: string, name: string) {
  return `  ${command} || { echo 'FAIL: ${name}'; exit 1; }`;
}

const packagedRuntime = [
  '  case "$(uname -m)" in',
  '    aarch64) runtime=runtime/linux-arm64/hertzbeat-otel-runtime ;;',
  '    x86_64) runtime=runtime/linux-amd64/hertzbeat-otel-runtime ;;',
  '    *) echo "FAIL: unsupported CPU"; exit 1 ;;',
  '  esac',
  '  test -x "$runtime" || { echo "FAIL: $runtime"; exit 1; }'
];

// bin/startup.sh gives a bundled JVM precedence, even when a newer system Java is on PATH.
const collectorJava = [
  '  jvm=java',
  '  if test -f ./java/bin/java; then jvm=./java/bin/java; fi',
  required('command -v awk', 'awk'),
  '  major=$("$jvm" -XshowSettings:properties -version 2>&1 | awk \'$1=="java.specification.version" {print $3}\')',
  required('[[ $major =~ ^[0-9]+$ && $major -ge 25 ]]', 'Java 25+')
];

// Check exported byte lengths in a child shell. Never expand installation
// secrets into command arguments or paste their values into the guide.
const newInstallation = [
  required(
    "LC_ALL=C bash -c '[[ -v COMMON_SECRET && ${#COMMON_SECRET} =~ ^(16|24|32)$ ]]'",
    'COMMON_SECRET (16, 24 or 32 bytes)'
  ),
  required(
    "LC_ALL=C bash -c '[[ ! -v CLUSTER_AUTH_ACTIVE_SECRET || ${#CLUSTER_AUTH_ACTIVE_SECRET} == 0 || ${#CLUSTER_AUTH_ACTIVE_SECRET} -ge 32 ]]'",
    'CLUSTER_AUTH_ACTIVE_SECRET (at least 32 bytes when set)'
  ),
  required('listeners=$(netstat -tln)', 'netstat -tln'),
  '  for port in 1159 4317 4318 8888 13133; do',
  '    if grep -Eq ":$port[[:space:]]" <<<"$listeners"; then echo "FAIL: TCP $port in use"; exit 1; fi',
  '  done'
];

export function collectorPreflight(path: string, merging: boolean, request: boolean) {
  const checks = [
    '(',
    required('test -r bin/startup.sh', 'bin/startup.sh'),
    required('command -v netstat', 'netstat (net-tools)'),
    ...collectorJava,
    ...packagedRuntime
  ];
  if (!merging) checks.push(...newInstallation);
  if (request) checks.push(required('command -v curl', 'curl'));
  let status = '  echo OK';
  if (path) {
    const dir = path.slice(0, path.lastIndexOf('/'));
    checks.push(required(`test -x '${dir}' && test -r '${dir}'`, `read ${dir}`));
    if (!path.endsWith('/*.log')) checks.push(required(`test -f '${path}' && test -r '${path}'`, `read ${path}`));
    else if (!merging) status = `  if test -w '${dir}'; then echo OK; else echo 'OK (read only)'; fi`;
  }
  // Keep failures inside the subshell so pasting these checks never closes the operator's shell.
  return [...checks, status, ')'].join('\n');
}

export function validLogPath(value: string) {
  return (
    value.length <= 512 &&
    /^\/var\/log\/(?:[A-Za-z0-9_][A-Za-z0-9._-]*\/)+(?:[A-Za-z0-9_][A-Za-z0-9._-]*|\*)\.log$/.test(value)
  );
}

// The packaged filelog receiver saves a checkpoint after each poll, even before an empty file has a fingerprint.
export function fileLogCheckpoint(service: string) {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(service)) return '';
  return `stat -c '%y' -- 'data/otel-runtime/receiver_filelog_${service}'`;
}

export function sampleLogFile(value: string) {
  return validLogPath(value) && value.endsWith('/*.log') ? value.slice(0, -5) + 'hertzbeat-sample.log' : undefined;
}

export function suggestedLogPath(service: string) {
  const path = '/var/log/' + service.trim() + '/*.log';
  return validLogPath(path) && !service.includes('/') ? path : undefined;
}
