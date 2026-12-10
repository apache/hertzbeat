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
import { PrivateCommandInbox } from './private-command-inbox.mjs';

function pipe() {
  const waiting = [], queued = [];
  return { push(value) { if (waiting.length) waiting.shift()({ value, done: value === undefined }); else queued.push(value); },
    iterator: { next: () => {
      if (!queued.length) return new Promise(resolve => waiting.push(resolve));
      const value = queued.shift(); return Promise.resolve({ value, done: value === undefined });
    } } };
}

test('one private reader dispatches approvals while execution awaits a nested reply', async () => {
  const source = pipe(), controlled = [];
  const inbox = new PrivateCommandInbox(source.iterator, { control: async value => {
    if (!value.type.startsWith('domain')) return false;
    controlled.push(value.id); return true;
  } });
  const first = inbox.read();
  source.push(JSON.stringify({ id: 'start', type: 'execute' })); assert.equal((await first).id, 'start');
  source.push(JSON.stringify({ id: 'poll', type: 'domainPending' }));
  source.push(JSON.stringify({ id: 'grant', type: 'domainApply' }));
  source.push(JSON.stringify({ id: 'nested', type: 'credential' }));
  assert.equal((await inbox.read()).id, 'nested'); assert.deepEqual(controlled, ['poll', 'grant']);
  source.push(undefined); assert.equal(await inbox.read(), undefined);
});

test('oversize or excessive queued frames fail closed and disconnect is delivered once', async () => {
  for (const oversize of [true, false]) {
    const source = pipe(), disconnected = [];
    const inbox = new PrivateCommandInbox(source.iterator, { control: async () => false,
      onDisconnect: error => disconnected.push(error?.message), maxQueued: 1, maxBytes: 32 });
    if (oversize) source.push('x'.repeat(33));
    else { source.push('{}'); source.push('{}'); }
    await new Promise(resolve => setImmediate(resolve));
    await assert.rejects(inbox.read(), oversize ? /FRAME_LIMIT/ : /FRAME_QUEUE_LIMIT/);
    assert.equal(disconnected.length, 1);
  }
});

test('a second consumer cannot steal a reply from an active nested exchange', async () => {
  const source = pipe(), inbox = new PrivateCommandInbox(source.iterator, { control: async () => false });
  const pending = inbox.read();
  await assert.rejects(inbox.read(), /PRIVATE_READER_BUSY/);
  source.push(undefined); assert.equal(await pending, undefined);
});

for (const ending of ['close', 'EOF']) {
  test(`${ending} disconnects immediately while a private policy RPC is pending and fences late delivery`, async () => {
    const source = pipe(), disconnected = [];
    let finish;
    const inbox = new PrivateCommandInbox(source.iterator, { control: value => value.type === 'domainApply'
      ? new Promise(resolve => { finish = resolve; }) : false,
    onDisconnect: error => disconnected.push(error) });
    const reply = inbox.read();
    source.push(JSON.stringify({ id: 'grant', type: 'domainApply' }));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(typeof finish, 'function');
    source.push(ending === 'close' ? JSON.stringify({ id: 'close', type: 'close' }) : undefined);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(inbox.connected, false);
    assert.equal(disconnected.length, 1);
    assert.equal(await reply, undefined);
    finish(false);
    source.push(undefined);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(await inbox.read(), undefined);
    assert.equal(disconnected.length, 1);
  });
}

test('queued replies and new commands cannot pass an earlier policy ACK', async () => {
  const source = pipe(), calls = [];
  let acknowledge;
  const inbox = new PrivateCommandInbox(source.iterator, { control: async value => {
    calls.push(value.type);
    if (value.type !== 'domainApply') return false;
    await new Promise(resolve => { acknowledge = resolve; }); return true;
  } });
  let delivered = false;
  const reply = inbox.read().then(value => { delivered = true; return value; });
  source.push(JSON.stringify({ id: 'grant', type: 'domainApply' }));
  source.push(JSON.stringify({ id: 'credential', type: 'credential' }));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, ['domainApply']); assert.equal(delivered, false);
  acknowledge();
  assert.equal((await reply).id, 'credential');
  assert.deepEqual(calls, ['domainApply', 'credential']);
  source.push(undefined);
});
