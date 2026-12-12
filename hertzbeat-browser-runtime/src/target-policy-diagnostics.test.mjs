/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, stat, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { TargetPolicyDiagnostics } from './target-policy-diagnostics.mjs';

test('stage diagnostics preserve errors, redact values, deduplicate and bound files', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'hb-target-diagnostic-'));
  try {
    const diagnostics = new TargetPolicyDiagnostics(directory);
    const error = Object.assign(new Error('secret-url.example'), { code: 'BROWSER_EGRESS_TARGET_UNCONFIRMED' });
    for (const stage of ['GATE_APPLY', 'OWNER_APPLY', 'NATIVE_APPLY', 'REQUEST_INSPECT']) {
      for (let i = 0; i < 3; i++) await assert.rejects(diagnostics.run(stage, () => { throw error; }), e => e === error);
    }
    await assert.rejects(diagnostics.run('secret-stage', () => { throw error; }), e => e === error);
    const files = await readdir(directory);
    assert.equal(files.length, 4);
    for (const file of files) {
      const text = await readFile(join(directory, file), 'utf8');
      const row = JSON.parse(text);
      assert.deepEqual(Object.keys(row).sort(), ['code', 'stage']);
      assert.equal(row.code, error.code);
      assert(!text.includes('secret'));
      assert.equal((await stat(join(directory, file))).mode & 0o777, 0o600);
    }
    assert.equal(await diagnostics.run('OWNER_APPLY', () => 42), 42);
    const unknown = new TargetPolicyDiagnostics(directory);
    await assert.rejects(unknown.run('REQUEST_INSPECT', () => { throw Object.assign(new Error('private'), { code: 'private-value' }); }));
    const contents = await Promise.all((await readdir(directory)).map(file => readFile(join(directory, file), 'utf8')));
    assert(contents.some(text => JSON.parse(text).code === 'UNKNOWN'));
    assert(contents.every(text => !text.includes('private')));
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('diagnostic I/O failure does not replace the policy error', async () => {
  const diagnostics = new TargetPolicyDiagnostics('/nonexistent/hb-target-diagnostic');
  const original = new Error('original');
  await assert.rejects(diagnostics.run('GATE_APPLY', () => { throw original; }), error => error === original);
});


test('owner DNS and queue errors retain only their exact fixed enum', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'hb-owner-dns-diagnostic-'));
  try {
    const codes = ['BROWSER_DNS_PROBE_FAILED', 'BROWSER_DNS_CLOSED', 'BROWSER_DNS_START_FAILED', 'BROWSER_EGRESS_TARGET_QUEUE_TIMEOUT'];
    for (const code of codes) {
      const diagnostics = new TargetPolicyDiagnostics(directory);
      const error = Object.assign(new Error('private-host.example'), { code });
      await assert.rejects(diagnostics.run('OWNER_APPLY', () => { throw error; }), value => value === error);
    }
    const rows = await Promise.all((await readdir(directory)).map(async file => JSON.parse(await readFile(join(directory, file), 'utf8'))));
    assert.deepEqual(rows.map(row => row.code).sort(), codes.sort());
    assert(rows.every(row => row.stage === 'OWNER_APPLY' && Object.keys(row).length === 2));
  } finally { await rm(directory, { recursive: true, force: true }); }
});
