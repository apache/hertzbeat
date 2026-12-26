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

import { existsSync, mkdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, evidence, test } from './browser';
import { binary, execute } from './program';
import { platformName } from './sandbox';
import { sha256, type Session } from './wizard';

const pinned = {
  arm64: '2d5c09d39b8bfb3d5d86c6d5646388ffbd59c08262129e1efa0e24a969ee14ad',
  amd64: 'd18d46290e760f6bdd3bed1a5d867e3431609532f429976d70082f37418872b8'
};

// Network access is disabled. Let curl read only the exact public release URL verified by
// the dependency step. Pass the entire reviewed clipboard program to Bash unchanged.
export function installedArchive(dir: string, script: string, name: 'CONTRIB' | 'VECTOR', url: string, hash: string) {
  const archive = binary(name + '_ARCHIVE');
  expect(checksum(dir, archive)).toBe(hash);
  const cache = join(dir, '.downloads');
  mkdirSync(cache, { mode: 0o700 });
  writeFileSync(
    join(cache, 'curl'),
    `#!/bin/sh
set -eu
test "$#" = 6
test "$1 $2 $3 $4" = "-fLsS --retry 3 -o"
test "$6" = "$ARCHIVE_URL"
cp -- "$ARCHIVE" "$5"
`,
    { mode: 0o700, flag: 'wx' }
  );
  return execute(
    dir,
    '/bin/bash',
    ['-s'],
    { PATH: cache + ':/usr/bin:/bin', ARCHIVE: archive, ARCHIVE_URL: url },
    script
  );
}

function checksum(dir: string, path: string) {
  return execute(dir, 'sha256sum', [path]).split(' ')[0];
}

export const contrib = './.hertzbeat-contrib/otelcol-contrib';

export async function installContrib(s: Session, dir: string) {
  return test.step('Install and verify the native Contrib archive in this guide directory', () => {
    const arch = platformName();
    const url = `https://github.com/open-telemetry/opentelemetry-collector-releases/releases/download/v0.167.0/otelcol-contrib_0.167.0_linux_${arch}.tar.gz`;
    const installer = s.blocks.install_contrib;
    const bin = join(dir, contrib);
    expect(existsSync(bin)).toBe(false);
    const command = sha256(installer);
    expect(command).toBe('5605e4a520d36a9cd5c18006f698b5401ca446f0125751e5877a5599d06e88ad');
    expect(installer).toContain(url);
    const version = '0.167.0';
    const output = installedArchive(dir, installer, 'CONTRIB', url, pinned[arch]);
    expect(output).toContain('contrib.tar.gz: OK');
    expect(output).toContain('otelcol-contrib version ' + version);
    const mode = statSync(bin).mode & 0o777;
    expect(mode).toBe(0o700);
    expect(execute(dir, bin, ['--version'])).toContain(version);
    evidence(s.tag + '-installation', {
      url,
      archive: pinned[arch],
      command,
      version,
      mode,
      executable: checksum(dir, bin)
    });
    return bin;
  });
}

// One binary per guide is several hundred MiB. Keep the checksums and the process evidence.
export function removeContrib(dir: string) {
  unlinkSync(join(dir, contrib));
}
