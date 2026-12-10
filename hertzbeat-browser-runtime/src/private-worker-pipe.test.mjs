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
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(predicate) {
  const deadline = Date.now() + 3000;
  while (!predicate()) {
    assert(Date.now() < deadline, 'private worker did not reach its checkpoint');
    await delay(10);
  }
}

// Copy the exact entry points; substitute only browser owners with synthetic, delayed ACKs.
async function fixture(kind, domainError) {
  const directory = await mkdtemp(join(tmpdir(), 'hb-private-pipe-'));
  for (const name of [`${kind}-worker.mjs`, 'private-command-inbox.mjs', 'target-policy-codes.mjs']) {
    await copyFile(new URL(name, import.meta.url), join(directory, name));
  }
  const domainCommand = domainError ? `async domainCommand() { throw new Error(${JSON.stringify(domainError)}); }` : `async domainCommand() {
    process.stderr.write('RPC_PENDING\\n');
    await new Promise(resolve => setTimeout(resolve, 600));
    process.stderr.write('LATE_ACK\\n'); return { status: 'APPLIED' };
  }`;
  if (kind === 'flow') {
    await copyFile(new URL('recording-fill-channel.mjs', import.meta.url), join(directory, 'recording-fill-channel.mjs'));
    await writeFile(join(directory, 'worker.mjs'), `
      import { createRuntimeShutdown } from ${JSON.stringify(new URL('runtime-shutdown.mjs', import.meta.url).href)};
      export const runtimeShutdown = createRuntimeShutdown(() => ({}));
      export async function runRequest(request, { flow }) {
        flow.browser = { close: async () => {}, isConnected: () => false };
        flow.originPolicy = { capability: { mode: 'managed-target-v1' } };
        if (request.task.phase === 'ready') return { status: 'PASSED' };
        process.stderr.write('EXECUTING\\n'); return new Promise(() => {});
      }
    `);
    await writeFile(join(directory, 'flow-workspace.mjs'), `
      export class FlowWorkspace {
        constructor() {} assertExecutable() {} async execute(action) { return action(); }
        ${domainCommand}
        async command() { process.stderr.write('UNEXPECTED_COMMAND\\n'); return {}; }
        async close() { process.stderr.write('CLEANED\\n'); }
      }
    `);
    await writeFile(join(directory, 'human-login-channel.mjs'), 'export async function humanLoginChannel() {}');
    await writeFile(join(directory, 'target-scope.mjs'), 'export function configuredOrigin() {}');
  } else {
    await writeFile(join(directory, 'operator-session.mjs'), `
      export class OperatorSession {
        async open() {} async command() { return {}; }
        ${domainCommand}
        async close() { process.stderr.write('CLEANED\\n'); }
      }
    `);
  }
  const child = spawn(process.execPath, [join(directory, `${kind}-worker.mjs`)], {
    env: { PATH: process.env.PATH }, stdio: ['pipe', 'pipe', 'pipe'],
  });
  const closed = once(child, 'close');
  const replies = [], lines = createInterface({ input: child.stdout });
  lines.on('line', value => replies.push(JSON.parse(value)));
  let stderr = '';
  child.stderr.on('data', value => { stderr += value; });
  child.stdin.on('error', () => {});
  return { child, closed, replies, send: value => child.stdin.write(`${JSON.stringify(value)}\n`),
    stderr: () => stderr, async dispose() {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      await closed; lines.close(); await rm(directory, { recursive: true, force: true });
    } };
}

for (const kind of ['flow', 'operator']) {
  test(`${kind} reports failed decisions using the Collector's error vocabulary`, async () => {
    for (const [internal, expected] of [
      ['DOMAIN_TARGET_UNRESOLVED', 'BROWSER_TARGET_DNS_UNRESOLVED'],
      ['DOMAIN_TARGET_FORBIDDEN', 'BROWSER_TARGET_HARD_DENY'],
      ['DOMAIN_REALM_CHANGED', 'BROWSER_TARGET_REALM_CHANGED'],
      ['DOMAIN_APPROVAL_REQUIRED', 'BROWSER_TARGET_AUTHORIZATION_REQUIRED'],
      ['DOMAIN_STALE', 'DOMAIN_STALE'],
      ['DOMAIN_UNVERIFIED', 'DOMAIN_UNVERIFIED'],
      ['BROWSER_TARGET_POLICY_CONFLICT', 'BROWSER_TARGET_POLICY_CONFLICT'],
      ['DOMAIN_UNRECOGNIZED', 'DOMAIN_INVALID'],
    ]) {
      const f = await fixture(kind, internal);
      try {
        const deadline = Date.now() + 30_000;
        f.send(kind === 'flow' ? { id: 'open', type: 'execute', deadline,
          request: { timeoutMs: 25_000, task: { phase: 'ready' } } } : { id: 'open', type: 'open', config: {} });
        await waitFor(() => f.replies.some(reply => reply.id === 'open'));
        const binding = { leaseId: '11111111-1111-4111-8111-111111111111',
          contextId: '22222222-2222-4222-8222-222222222222', deadline };
        f.send({ id: 'decision', type: 'domainApply', binding });
        await waitFor(() => f.replies.some(reply => reply.id === 'decision'));
        const response = f.replies.find(reply => reply.id === 'decision');
        assert.deepEqual(response.domainReply ?? response, { id: 'decision', kind: 'domainApply', binding, errorCode: expected });
        if (kind === 'operator') assert.equal(response.error, expected);
      } finally { await f.dispose(); }
    }
  });
}

for (const kind of ['flow', 'operator']) for (const ending of ['close', 'EOF']) {
  for (const active of kind === 'flow' ? [false, true] : [false]) {
    test(`${kind} ${active ? 'executing' : 'idle'} ${ending} cancels a pending policy RPC without a late reply`, async () => {
      const f = await fixture(kind), deadline = Date.now() + 30_000;
      try {
        f.send(kind === 'flow' ? { id: 'open', type: 'execute', deadline,
          request: { timeoutMs: 25_000, task: { phase: 'ready' } } } : { id: 'open', type: 'open', config: {} });
        await waitFor(() => f.replies.some(value => value.id === 'open'));
        if (active) {
          f.send({ id: 'run', type: 'execute', deadline, request: { timeoutMs: 25_000, task: { phase: 'check' } } });
          await waitFor(() => f.stderr().includes('EXECUTING'));
        }
        f.send({ id: 'grant', type: 'domainApply', binding: {
          leaseId: '11111111-1111-4111-8111-111111111111',
          contextId: '22222222-2222-4222-8222-222222222222', deadline,
        } });
        await waitFor(() => f.stderr().includes('RPC_PENDING'));
        f.send({ id: 'queued', type: kind === 'flow' ? 'workspace' : 'frame', action: 'view', deadline });
        const started = Date.now();
        if (ending === 'close') f.send({ id: 'close', type: 'close' }); else f.child.stdin.end();
        let watchdog;
        try {
          await Promise.race([f.closed, new Promise((resolve, reject) => {
            watchdog = setTimeout(() => reject(new Error('worker exceeded cancellation grace')), 2600);
          })]);
        } finally { clearTimeout(watchdog); }
        assert(Date.now() - started < 2400);
        assert.equal(f.child.exitCode, active ? 124 : 0, f.stderr());
        assert(f.stderr().includes('CLEANED'));
        assert.equal(f.stderr().includes('UNEXPECTED_COMMAND'), false);
        assert.equal(f.replies.some(value => ['grant', 'queued'].includes(value.id)), false);
        if (kind === 'flow' && !active) assert(f.stderr().includes('LATE_ACK'), 'late owner ACK actually settled after closure');
      } finally { await f.dispose(); }
    });
  }
}
