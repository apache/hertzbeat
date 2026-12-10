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
import { targetAddressSetFingerprint } from './egress-target-policy.mjs';
import { readFile } from 'node:fs/promises';
// Keep the real apply/close bodies. Only startup/native IO is replaced in this test-only module.
const url = new URL('./browser-egress.mjs', import.meta.url);
let source = (await readFile(url, 'utf8')).replaceAll('import.meta.url', JSON.stringify(url.href));
source = source.replace(/from '(\.\/[^']+)'/g, (_, name) => `from '${new URL(name, url).href}'`);
source = source.replace('class BrowserEgress {', `export class BrowserEgress {
  fixtureSetup(fixture) {
    this.fixture = fixture;
    this.#targetPolicy = fixture.policy;
    this.#nativeState = { generation: fixture.generation, revision: '0' };
    this.#nativeNetworkSignature = 'a'.repeat(64);
    this.#dns = fixture.previous;
    this.#socket = fixture.socket;
    this.#resolveNative();
  }
  fixtureReply(id, reply) {
    const entry = this.#commands.get(id);
    if (entry) { clearTimeout(entry.timer); this.#commands.delete(id); entry.resolve(reply); }
  }
  fixtureState() { return { revision: this.#nativeState.revision, policy: this.#targetPolicy, dns: this.#dns }; }
`);
source = source.replace('  async #startDns(policy) {', '  async #startDns(policy) { return this.fixture.resolver;');
source = source.replace('  async #targetCommand(command) {', '  async #targetCommand(command) { if (this.fixture.reply) return this.fixture.reply(command);');
const { BrowserEgress } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
const flush = async () => { for (let i = 0; i < 16; i++) await Promise.resolve(); };
for (const cause of ['close', 'root']) test(`real apply body rejects late cleanup commit after ${cause}`, async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
  let finishCleanup;
  const previous = { close: () => new Promise(resolve => { finishCleanup = resolve; }) };
  const generation = '11111111-1111-4111-8111-111111111111';
  const binding = { principal: 'fixture', workspace: '', rootFlowId: 'flow', targetId: 'target', collectorZone: 'zone', browserSessionId: generation, revision: '0', expiresAt: 2000 };
  const policy = { protocol: 'managed-target-v1', binding, grants: [] };
  const owner = new BrowserEgress();
  owner.fixtureSetup({ policy, generation, previous, resolver: { address: '127.0.0.1:1' }, reply: command => ({ protocol: 'managed-target-v1', applied: true,
    revision: command.policy.binding.revision, binding: command.policy.binding, networkRealmSha256: 'a'.repeat(64), generation,
    authorityFingerprint: 'b'.repeat(64), closedOrigins: [] }) });
  const pending = assert.rejects(owner.applyTargetPolicy(policy));
  await flush(); assert.equal(typeof finishCleanup, 'function');
  if (cause === 'close') await owner.close(); else { t.mock.timers.tick(1000); await flush(); }
  await pending; finishCleanup({ status: 'COMPLETE' }); await flush();
  assert.equal(owner.fixtureState().revision, '0');
  assert.equal(owner.fixtureState().policy, policy);
  assert.equal(owner.fixtureState().dns, previous);
});

test('real inspect and wire timer bodies allow two serial four-second native commands', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
  const generation = '11111111-1111-4111-8111-111111111111';
  const owner = new BrowserEgress(); let serial = Promise.resolve(); const sent = [];
  const socket = { destroyed: false, destroy() { this.destroyed = true; }, write(frame) {
    if (frame === 'STOP\n') return;
    const { command } = JSON.parse(frame); sent.push(command.origin);
    serial = serial.then(() => new Promise(resolve => setTimeout(() => {
      owner.fixtureReply(command.id, { target: { origin: command.origin, addresses: ['1.1.1.1'],
        addressClasses: ['PUBLIC'], addressSetFingerprint: targetAddressSetFingerprint(['1.1.1.1']), port: 443,
        eligibility: 'APPROVABLE', private: false, generation } }); resolve();
    }, 4000)));
  } };
  owner.fixtureSetup({ generation, policy: { binding: { expiresAt: 30000 } }, socket });
  const first = owner.inspectTarget('https://one.example');
  const second = owner.inspectTarget('https://two.example').then(value => value, error => error.code);
  await flush(); t.mock.timers.tick(4000); await flush(); await first;
  t.mock.timers.tick(1500); await flush(); t.mock.timers.tick(2500); await flush();
  assert.equal(typeof await second, 'object');
  assert.deepEqual(sent, ['https://one.example:443', 'https://two.example:443']);
});
