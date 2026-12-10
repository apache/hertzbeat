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
import { createHash, randomUUID } from 'node:crypto';
import { openOwnedBrowser, validateOwnedBrowserBootstrap } from './owned-browser.mjs';

function bootstrapFixture() {
  const deadline = Date.now() + 60_000, contextId = randomUUID();
  const bootstrap = { binding: { leaseId: randomUUID(), contextId, deadline }, seq: 1, nonce: randomUUID(),
    epoch: { bindingId: randomUUID(), permanent: '0', session: '0' }, allowlist: ['http://10.1.2.3:8080'],
    intentId: null, intentDecision: null, executionMode: 'INTERACTIVE', documentGrants: [], denials: [],
    rootAdmission: { origin: 'http://10.1.2.3:8080', source: 'EXPLICIT_USER_START' },
    targetPolicy: { protocol: 'managed-target-v1', binding: { principal: 'operator', workspace: 'default',
      rootFlowId: 'recording', targetId: 'browser', collectorZone: 'collector', browserSessionId: contextId,
      revision: '0', expiresAt: deadline }, grants: [] } };
  return bootstrap;
}

test('owned browser admission rejects legacy authority, a changed root and executable policy fields', () => {
  const bootstrap = bootstrapFixture(), { deadline } = bootstrap.binding;
  assert.doesNotThrow(() => validateOwnedBrowserBootstrap(bootstrap, 'http://10.1.2.3:8080/path', deadline));
  for (const change of [
    { targetPolicy: undefined }, { documentGrants: undefined }, { intentDecision: 'ALLOW' },
    { targetPolicy: { ...bootstrap.targetPolicy, dns: { views: [] } } },
    { rootAdmission: { ...bootstrap.rootAdmission, origin: 'http://10.1.2.4:8080' } },
    { binding: { ...bootstrap.binding, contextId: randomUUID() } },
  ]) assert.throws(() => validateOwnedBrowserBootstrap({ ...bootstrap, ...change }, 'http://10.1.2.3:8080/', deadline), /DOMAIN_UNVERIFIED/);
});

test('explicit screenshot recording reaches the real egress owner without allocating a desktop', async () => {
  const bootstrap = bootstrapFixture();
  bootstrap.targetPolicy.binding.targetId = 'direct-recording';
  bootstrap.targetPolicy.binding.rootFlowId = 'direct-recording:v1:' + createHash('sha256').update(bootstrap.rootAdmission.origin).digest('hex');
  const options = { url: bootstrap.rootAdmission.origin, deadline: bootstrap.binding.deadline, domainBootstrap: bootstrap,
    environment: { HERTZBEAT_BROWSER_WORKSPACE_TRANSPORT: 'screenshot', HERTZBEAT_BROWSER_EGRESS_MODE: 'namespace' } };
  const owned = {};
  // Cancel at registration, before the native provider can allocate or launch anything.
  await assert.rejects(openOwnedBrowser({ ...options, register: value => Object.assign(owned, value),
    cancelled: () => Boolean(owned.egress) }));
  assert.ok(owned.egress, 'the protected egress owner must receive the recording');
  assert.equal(owned.egress.capability.status, 'UNVERIFIED');
  assert.equal(owned.desktop, undefined);
  assert.equal(owned.browser, undefined);

  for (const changes of [
    { environment: { ...options.environment, HERTZBEAT_BROWSER_EGRESS_MODE: 'disabled' } },
    { environment: { HERTZBEAT_BROWSER_EGRESS_MODE: 'namespace' } },
    { storageState: { cookies: [], origins: [] } },
    { purpose: 'replay', environment: { ...options.environment, HERTZBEAT_BROWSER_EGRESS_MODE: 'chromium-proxy' } },
    { domainBootstrap: { ...bootstrap, executionMode: 'UNATTENDED' } },
    { domainBootstrap: { ...bootstrap, targetPolicy: { ...bootstrap.targetPolicy,
      binding: { ...bootstrap.targetPolicy.binding, targetId: 'operator' } } } },
    { domainBootstrap: { ...bootstrap, targetPolicy: { ...bootstrap.targetPolicy,
      binding: { ...bootstrap.targetPolicy.binding, rootFlowId: 'ordinary-workflow' } } } },
  ]) {
    const owners = [];
    await assert.rejects(openOwnedBrowser({ ...options, ...changes, register: value => owners.push(value) }), /DOMAIN_UNVERIFIED/);
    assert.deepEqual(owners, []);
  }
});

test('an operator renewal binding cannot be opened as a managed replay', async () => {
  const bootstrap = bootstrapFixture();
  bootstrap.targetPolicy.binding.rootFlowId = 'session:42';
  bootstrap.targetPolicy.binding.targetId = 'operator';
  const registrations = [];
  await assert.rejects(openOwnedBrowser({ environment: { HERTZBEAT_BROWSER_WORKSPACE_TRANSPORT: 'screenshot',
    HERTZBEAT_BROWSER_EGRESS_MODE: 'chromium-proxy' }, purpose: 'replay', url: bootstrap.rootAdmission.origin,
    deadline: bootstrap.binding.deadline, domainBootstrap: bootstrap, register: v => registrations.push(v) }), { code: 'DOMAIN_UNVERIFIED' });
  assert.deepEqual(registrations, []);
});
