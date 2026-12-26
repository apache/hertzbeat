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

import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { senderArchitecture } from './telemetry-platform';

const mod = 'github.com/open-telemetry/opentelemetry-collector-contrib/cmd/telemetrygen';
const checksum = 'h1:T31eoqKETrEvVDfNBz3G8oOxUwRJk5Jb7UoVM5YnZQY=';
const sha256 = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');

export function installTelemetrygen(cwd: string, tools: string, command: string) {
  const bin = join(cwd, '.hertzbeat-telemetrygen', 'telemetrygen');
  if (existsSync(bin) || command !== 'GOBIN="$PWD/.hertzbeat-telemetrygen" go install ' + mod + '@v0.167.0')
    throw new Error('Expected a fresh directory and the pinned installation command');
  const env = {
    HOME: cwd,
    PATH: join(tools, 'go/bin') + ':/usr/bin:/bin',
    GOTOOLCHAIN: 'local',
    GOMAXPROCS: '2',
    GOPATH: join(tools, 'gopath'),
    GOCACHE: join(tools, 'gocache'),
    GOPROXY: pathToFileURL(join(tools, 'gopath/pkg/mod/cache/download')).href
  };
  const run = spawnSync('/bin/bash', ['-e'], { input: command, cwd, env, timeout: 90_000 });
  if (run.status !== 0) throw new Error('Failed to install telemetrygen with the copied command');
  const info = execFileSync(join(tools, 'go/bin/go'), ['version', '-m', bin], { cwd, env, encoding: 'utf8' }).split(
    '\n'
  );
  for (const setting of ['GOOS=linux', 'GOARCH=' + senderArchitecture()]) {
    if (!info.some(line => line.trim() === 'build\t' + setting))
      throw new Error('Generator does not match the Linux sender');
  }
  const module = info[2]?.trim();
  const go = info[0]?.split(': ').at(-1);
  if (go !== 'go1.27.5' || module !== ['mod', mod, 'v0.167.0', checksum].join('\t'))
    throw new Error('Wrong Go toolchain or generator module');
  return { module, go, command: sha256(command), sha256: sha256(readFileSync(bin)) };
}

// Verify the complete program, including success detection, before handing any copied bytes to Bash.
export function expectedTelemetrygen(signal: string, args: string[]) {
  if (args.some(value => /['\n\r\0]/.test(value))) throw new Error('Unexpected telemetrygen parameter');
  const quoted = args
    .map((v, i) => (i === 0 || v.startsWith('--') || v === '1' || v === 'gen' ? v : "'" + v + "'"))
    .join(' ');
  const command = './.hertzbeat-telemetrygen/telemetrygen ' + quoted + ' ';
  const check =
    signal === 'traces'
      ? '( output=$(' + command + '2>&1) && [[ "$output" != *\' traces export: \'* ]] )'
      : command + '>/dev/null 2>&1';
  const expected =
    'if ' +
    check +
    "; then printf '%s\\n' 'telemetrygen: success'; else printf '%s\\n' 'telemetrygen: failed' >&2; false; fi";
  return expected;
}
