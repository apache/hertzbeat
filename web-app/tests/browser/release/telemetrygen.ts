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
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { expectedTelemetrygen, installTelemetrygen } from '../telemetry-command';
import { evidence, expect, test } from './browser';
import { binary, execute, scratch } from './program';
import { prove } from './readback';
import { localPort } from './sandbox';
import { observe, sha256, signals, startCheck, type Session, type Signal } from './wizard';

// The launch arguments must equal the copied command, including the signal URL and
// quoted OTLP attributes and error handling. Accept only this exact, independently reconstructed program.
function expectedCommand(s: Session, signal: Signal, grpc: boolean, local: boolean) {
  const args = [
    signal,
    ...(grpc ? [] : ['--otlp-http', '--otlp-http-url-path', (local ? '/v1/' : '/api/otlp/v1/') + signal]),
    '--otlp-insecure',
    '--otlp-endpoint',
    '127.0.0.1:' + (local ? (grpc ? 4317 : 4318) : localPort(grpc ? 'GRPC' : 'HTTP')),
    ...(local ? [] : ['--otlp-header', 'Authorization="Bearer ' + s.token + '"']),
    '--service',
    s.service.name,
    '--otlp-attributes',
    'service.namespace="' + s.service.namespace + '"',
    '--otlp-attributes',
    'deployment.environment.name="' + s.service.environment + '"',
    '--otlp-attributes',
    'service.instance.id="' + s.service.serviceInstanceId + '"',
    '--' + signal,
    '1',
    ...(signal === 'metrics' ? ['--otlp-metric-name', 'gen'] : [])
  ];
  return expectedTelemetrygen(signal, args);
}

function run(s: Session, dir: string, copied: string, expected: string, lines: number) {
  if (!Object.values(s.service).every(value => /^[a-z0-9-]+$/.test(value)) || copied !== expected)
    throw new Error('Unexpected telemetrygen command');
  const status = execute(dir, '/bin/bash', ['-e'], {}, copied);
  expect(status.split('\n')).toEqual(Array<string>(lines).fill('telemetrygen: success'));
}

async function install(s: Session) {
  const tag = s.tag;
  const dir = scratch(tag + '-generator'),
    tools = binary('CLIENTS');
  await test.step('Run the copied install command and verify the resulting Go module and binary', () => {
    const installed = installTelemetrygen(dir, tools, s.blocks.install_telemetrygen);
    expect(installed.go).toBe('go1.27.5');
    expect(installed.module).toContain('/cmd/telemetrygen\tv0.167.0\th1:');
    expect(installed.command).toBe(sha256(s.blocks.install_telemetrygen));
    expect(installed.sha256).toBe(execute(dir, 'sha256sum', ['.hertzbeat-telemetrygen/telemetrygen']).split(' ')[0]);
    evidence(tag + '-telemetrygen', installed);
  });
  return dir;
}

export async function sendQuickStart(s: Session, grpc: boolean) {
  await expect(s.page.locator('[data-first-action]')).toContainText('send demo data for ' + s.service.name);
  await expect(s.page.locator('[data-optional="cleanup"]')).toContainText('The receiver keeps the demo data.');
  const dir = await install(s);
  await startCheck(s);
  for (const signal of signals) {
    await test.step('Execute the copied ' + signal + ' command against the selected intake', () => {
      run(s, dir, s.blocks['send_' + signal], expectedCommand(s, signal, grpc, false), 1);
    });
  }
  await verify(s);
  await test.step('Remove only the verified generator in this empty test directory', () => {
    const target = join(dir, '.hertzbeat-telemetrygen');
    expect(s.blocks.cleanup_telemetrygen).toBe('rm -rf -- .hertzbeat-telemetrygen');
    expect(existsSync(join(target, 'telemetrygen'))).toBe(true);
    execute(dir, '/bin/bash', ['-e'], {}, s.blocks.cleanup_telemetrygen);
    expect(existsSync(target)).toBe(false);
    evidence(s.tag + '-cleanup', { removed: true, sha256: sha256(s.blocks.cleanup_telemetrygen) });
  });
}

async function verify(s: Session, phase?: string) {
  await prove(
    s,
    await observe(s, signals),
    [
      { signal: 'metrics', metric: 'gen', value: 0 },
      { signal: 'logs', marker: 'the message' },
      { signal: 'traces', marker: 'lets-go' }
    ],
    phase
  );
}

export async function localProbe(s: Session, wires: ('http' | 'grpc')[]) {
  const dir = await install(s);
  for (const wire of wires) {
    await test.step(
      'Execute the three-signal ' + wire + ' example on loopback without upstream credentials',
      async () => {
        const id = 'probe_' + wire;
        const command = s.blocks[id];
        const expected = signals.map(signal => expectedCommand(s, signal, wire === 'grpc', true)).join(' &&\n');
        expect(command.includes(s.token)).toBe(false);
        await startCheck(s);
        run(s, dir, command, expected, 3);
        await verify(s, 'probe-' + wire);
        evidence(s.tag + '-probe-' + wire, { wire, sha256: sha256(command) });
      }
    );
  }
}
