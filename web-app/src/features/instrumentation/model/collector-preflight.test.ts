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

import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { describe, expect, it } from 'vitest';

import { collectorPreflight, fileLogCheckpoint } from './collector-preflight';

function runProbe(
  system: string,
  bundled?: string,
  busy?: number,
  merge = false,
  keys: Record<string, string> = { COMMON_SECRET: 'x'.repeat(32) }
) {
  const cwd = mkdtempSync(join(tmpdir(), 'hb-collector-preflight-'));
  const fakeJava = (version: string) => "echo '    java.specification.version = " + version + "' >&2";
  try {
    mkdirSync(join(cwd, 'bin'));
    writeFileSync(join(cwd, 'bin/startup.sh'), '');
    for (const arch of ['arm64', 'amd64']) {
      const dir = join(cwd, 'runtime/linux-' + arch);
      mkdirSync(dir, { recursive: true });
      symlinkSync('/bin/true', join(dir, 'hertzbeat-otel-runtime'));
    }
    if (bundled !== undefined) {
      const dir = join(cwd, 'java/bin');
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'java'), '#!/bin/sh\n' + fakeJava(bundled) + '\n', { mode: 0o700 });
    }
    const commands = [
      'java() { ' + fakeJava(system) + '; }',
      'netstat() { echo "tcp 0 0 127.0.0.1:' + (busy ?? 19537) + ' 0.0.0.0:* LISTEN"; }',
      collectorPreflight('', merge, false)
    ].join('\n');
    const result = spawnSync('/bin/bash', ['-s'], {
      cwd,
      env: { PATH: '/usr/bin:/bin', ...keys },
      input: commands,
      encoding: 'utf8',
      timeout: 5000
    });
    for (const value of Object.values(keys)) {
      if (value) expect((result.stdout + result.stderr).includes(value)).toBe(false);
    }
    return { code: result.status, output: result.stdout.trim().split('\n').at(-1) };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

describe.skipIf(process.platform !== 'linux')('Linux package preflight', () => {
  it('reads only this receiver’s checkpoint time even when a sibling is advancing', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'hb-filelog-'));
    try {
      const directory = join(cwd, 'data/otel-runtime');
      mkdirSync(directory, { recursive: true });
      const checkpoint = join(directory, 'receiver_filelog_Orders.API-1');
      const command = fileLogCheckpoint('Orders.API-1');
      const read = () => spawnSync('/bin/bash', ['-ec', command], { cwd, encoding: 'utf8' });
      writeFileSync(checkpoint + '-other', '');
      expect(read().status).not.toBe(0);
      writeFileSync(checkpoint, '');
      const first = read();
      expect(first.status).toBe(0);
      utimesSync(checkpoint + '-other', 10, 10);
      expect(read().stdout).toBe(first.stdout);
      utimesSync(checkpoint, 20, 20);
      expect(read().stdout).not.toBe(first.stdout);
      expect(fileLogCheckpoint("orders' $(echo bad)")).toBe('');
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('checks the actual launcher choice and requires Java 25 class support', () => {
    expect(runProbe('21')).toEqual({ code: 1, output: 'FAIL: Java 25+' });
    expect(runProbe('25', '21')).toEqual({ code: 1, output: 'FAIL: Java 25+' });
    expect(runProbe('21', '25')).toEqual({ code: 0, output: 'OK' });
    expect(runProbe('25')).toEqual({ code: 0, output: 'OK' });
    expect(runProbe('unknown')).toEqual({ code: 1, output: 'FAIL: Java 25+' });
  });

  it('checks exported installation key lengths in bytes without disclosing their contents', () => {
    const fresh = (keys: Record<string, string>) => runProbe('25', undefined, undefined, false, keys);
    expect(fresh({})).toEqual({ code: 1, output: 'FAIL: COMMON_SECRET (16, 24 or 32 bytes)' });
    for (const length of [15, 17, 23, 25, 31, 33]) {
      expect(fresh({ COMMON_SECRET: 'x'.repeat(length) }).code).toBe(1);
    }
    for (const length of [16, 24, 32]) {
      const common = { COMMON_SECRET: 'é'.repeat(length / 2) };
      expect(fresh(common)).toEqual({ code: 0, output: 'OK' });
      expect(fresh({ ...common, CLUSTER_AUTH_ACTIVE_SECRET: 'y'.repeat(31) }).code).toBe(1);
      expect(fresh({ ...common, CLUSTER_AUTH_ACTIVE_SECRET: 'y'.repeat(32) })).toEqual({ code: 0, output: 'OK' });
    }
    expect(runProbe('25', undefined, undefined, true, {})).toEqual({ code: 0, output: 'OK' });
  });

  it('allows existing listeners only in the merge flow', () => {
    for (const port of [1159, 4317, 4318, 8888, 13133]) {
      expect(runProbe('25', undefined, port)).toEqual({ code: 1, output: 'FAIL: TCP ' + port + ' in use' });
      expect(runProbe('25', undefined, port, true)).toEqual({ code: 0, output: 'OK' });
    }
  });
});
