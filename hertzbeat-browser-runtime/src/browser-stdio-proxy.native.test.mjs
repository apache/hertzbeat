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
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { request } from 'node:http';
import test from 'node:test';
import { readNativeTargetCapabilities } from './browser-egress.mjs';
import { openBrowserStdioProxy } from './browser-stdio-proxy.mjs';
import { pendingResetProtocol, targetAddressSetFingerprint } from './egress-target-policy.mjs';

const binary = process.env.HERTZBEAT_TEST_PUBLIC_STDIO_PROXY;
const nativeTest = { skip: !binary, timeout: 20_000 };
const bootstrap = () => ({
  protocol: 'managed-target-v1', grants: [], dns: { version: 'owner-doh-udp-v1', views: [] },
  binding: { principal: 'test', workspace: '', rootFlowId: 'flow', targetId: 'notes', collectorZone: 'test',
    browserSessionId: randomUUID(), revision: '0', expiresAt: Date.now() + 15_000 },
});

function getThroughProxy({ server, username, password }, origin) {
  return new Promise((resolve, reject) => {
    const req = request(server, { path: origin + '/', agent: false, headers: {
      Host: new URL(origin).host, 'Proxy-Authorization': 'Basic ' + Buffer.from(username + ':' + password).toString('base64'),
    }, signal: AbortSignal.timeout(4000) }, res => {
      res.resume();
      res.once('error', reject);
      res.once('end', () => resolve(res.statusCode));
    });
    req.once('error', reject);
    req.end();
  });
}

test('source-built stdio owner carries refused observations through ARM and consumes them at CUTOVER', nativeTest, async t => {
  const initial = bootstrap(), native = await readNativeTargetCapabilities(binary);
  let losses = 0;
  const owner = await openBrowserStdioProxy({ binary, targetPolicy: initial, onFailure: () => { losses++; } });
  t.after(() => owner.close());
  const identity = owner.proxyIdentity, credentials = owner.proxyCredentials();
  assert.equal(identity.networkRealmSha256, native.networkRealmSha256);
  assert.equal(identity.generation, owner.targetAuthority.generation);
  assert.equal(owner.pendingResetProtocol, pendingResetProtocol);
  const grant = { origin: 'http://approved.example:80', addresses: ['10.77.0.9'], private: true };
  const policy = (revision, grants) => ({ protocol: initial.protocol, binding: { ...initial.binding, revision }, grants });
  const first = await owner.applyTargetPolicy(policy('1', [grant]));
  const before = 'http://before.example:80', during = 'http://during.example:80';
  assert.equal((await owner.inspectTarget(before)).eligibility, 'UNRESOLVED');
  assert.deepEqual(await owner.pendingTargets(), []);
  assert.equal(await getThroughProxy(credentials, before), 403);
  const [row] = await owner.pendingTargets();
  assert.equal(row.origin, before);
  assert.equal(row.generation, first.generation);
  assert.equal(row.addressSetFingerprint, targetAddressSetFingerprint([]));

  const armed = await owner.applyTargetPolicy(policy('2', []), {
    expectedRevision: '1', pendingReset: { phase: 'ARM', generation: first.generation }, revokeOrigins: [grant.origin],
  });
  assert.deepEqual(armed.closedOrigins, [grant.origin]);
  assert.deepEqual(armed.pendingReset, { protocol: pendingResetProtocol, phase: 'ARMED', generation: armed.generation, revision: '2' });
  assert.equal(await getThroughProxy(credentials, during), 403);
  const rows = await owner.pendingTargets();
  assert.deepEqual(rows.map(value => value.origin).sort(), [before, during]);
  assert.equal(rows.find(value => value.origin === before).intentId, row.intentId);
  assert.ok(rows.every(value => value.generation === armed.generation));
  const next = await owner.applyTargetPolicy(policy('3', [grant]), {
    expectedRevision: '2', pendingReset: { phase: 'CUTOVER', generation: armed.generation },
  });
  assert.deepEqual(next.pendingReset, { ...armed.pendingReset, phase: 'CONSUMED' });
  assert.deepEqual(await owner.pendingTargets(), []);
  assert.equal(new Set([identity.generation, first.generation, armed.generation, next.generation]).size, 4);
  assert.ok([first, armed, next].every(ack => ack.networkPolicyFingerprint === identity.networkRealmSha256));
  assert.equal(owner.proxyIdentity, identity);
  await owner.close();
  assert.equal(losses, 0);
  assert.equal(owner.targetAuthority, undefined);
  assert.throws(() => owner.proxyCredentials(), { code: 'BROWSER_EGRESS_CLOSED' });
  t.diagnostic('Native revisions 0/1/2/3, one stable realm, four authority generations. Pending counts 0/1/2/0.');
});

test('shortened native authority expiry retires access before notifying its owner', nativeTest, async t => {
  const initial = bootstrap(), lost = Promise.withResolvers();
  let calls = 0;
  const owner = await openBrowserStdioProxy({ binary, targetPolicy: initial, onFailure(error) {
    calls++;
    lost.resolve({ code: error.code, identity: owner.proxyIdentity, authority: owner.targetAuthority });
  } });
  t.after(() => owner.close());
  await owner.applyTargetPolicy({ ...initial, binding: { ...initial.binding, revision: '1', expiresAt: Date.now() + 600 } });
  assert.deepEqual(await lost.promise, { code: 'BROWSER_EGRESS_TARGET_UNCONFIRMED', identity: undefined, authority: undefined });
  assert.equal(owner.pendingResetProtocol, undefined);
  await assert.rejects(owner.pendingTargets(), { code: 'BROWSER_EGRESS_CLOSED' });
  await owner.close();
  assert.equal(calls, 1);
});
