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
import { isPublicTarget, normalizeTargetOrigin, normalizeTargetPolicy, readExecutorTargetConfig, targetAddressSetFingerprint, validateInspectTarget } from './egress-target-policy.mjs';
import { mkdtemp, writeFile, rm, chmod, symlink, link, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('inspection validates explicit default HTTP and HTTPS ports', () => {
  for (const [origin, port] of [['http://example.test:80', 80], ['https://example.test:443', 443]]) {
    const target = { origin, port, addresses: ['1.1.1.1'], addressSetFingerprint: targetAddressSetFingerprint(['1.1.1.1']),
      eligibility: 'APPROVABLE', private: false, addressClasses: ['PUBLIC'] };
    assert.equal(validateInspectTarget(target), target);
    assert.equal(isPublicTarget(target), true);
  }
});

test('origin normalization excludes credentials, paths and private payload', () => {
  assert.equal(normalizeTargetOrigin('HTTPS://EXAMPLE.test'), 'https://example.test:443');
  for (const origin of ['https://user@example.test', 'https://example.test/path', 'https://example.test/?value=private', 'file:///tmp/local'])
    assert.throws(() => normalizeTargetOrigin(origin), { code: 'TARGET_POLICY_INVALID' });
});

test('executor configuration is an owner-only immutable file with explicit control-plane exclusions', async t => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'hb-target-config-')));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, 'executor.json');
  const config = { version: 'executor-target-config-v1', realm: { id: 'fixture-zone', version: '1' }, protectedAddresses: ['10.254.254.254'], dns: { version: 'owner-doh-udp-v1', views: [] } };
  await writeFile(path, JSON.stringify(config), { mode: 0o600 });
  const loaded = await readExecutorTargetConfig(path);
  assert.deepEqual(loaded, config);
  assert(Object.isFrozen(loaded.dns));
  await chmod(path, 0o644);
  await assert.rejects(readExecutorTargetConfig(path), { code: 'BROWSER_EGRESS_OPERATOR_CONFIG_INVALID' });
  await chmod(path, 0o600);
  const alias = join(directory, 'alias');
  await symlink(path, alias);
  await assert.rejects(readExecutorTargetConfig(alias), { code: 'BROWSER_EGRESS_OPERATOR_CONFIG_INVALID' });
  const hardlink = join(directory, 'hardlink');
  await link(path, hardlink);
  await assert.rejects(readExecutorTargetConfig(path), { code: 'BROWSER_EGRESS_OPERATOR_CONFIG_INVALID' });
  await rm(hardlink);
  for (const invalid of [{ ...config, protectedAddresses: [] }, { ...config, rootFlowId: 'untrusted' }, { ...config, realm: { id: '', version: '1' } },
    { ...config, protectedAddresses: ['::ffff:10.254.254.254'] }]) {
    await writeFile(path, JSON.stringify(invalid));
    await assert.rejects(readExecutorTargetConfig(path), { code: 'BROWSER_EGRESS_OPERATOR_CONFIG_INVALID' });
  }
  await writeFile(path, ' '.repeat(98305));
  await assert.rejects(readExecutorTargetConfig(path), { code: 'BROWSER_EGRESS_OPERATOR_CONFIG_INVALID' });
});

test('only the captured global workspace may be an empty identity', async () => {
  const { normalizeTargetPolicy } = await import('./egress-target-policy.mjs');
  const binding = { principal: 'fixture', workspace: '', rootFlowId: 'flow', targetId: 'target', collectorZone: 'zone',
    browserSessionId: '11111111-1111-4111-8111-111111111111', revision: '0', expiresAt: Date.now() + 60000 };
  assert.equal(normalizeTargetPolicy({ protocol: 'managed-target-v1', binding, grants: [] }).binding.workspace, '');
  for (const field of ['principal', 'rootFlowId', 'targetId', 'collectorZone', 'browserSessionId'])
    assert.throws(() => normalizeTargetPolicy({ protocol: 'managed-target-v1', binding: { ...binding, [field]: '' }, grants: [] }), { code: 'TARGET_POLICY_INVALID' });
});

test('binding limits match Java UTF-16 owner and target identities', () => {
  const binding = { principal: 'fixture', workspace: '', rootFlowId: 'flow', targetId: 'target', collectorZone: 'zone',
    browserSessionId: '11111111-1111-4111-8111-111111111111', revision: '0', expiresAt: Date.now() + 60000 };
  for (const field of ['principal', 'workspace', 'rootFlowId', 'targetId', 'collectorZone', 'browserSessionId']) {
    const limit = ['principal', 'workspace'].includes(field) ? 256 : 200;
    for (const value of ['a'.repeat(limit), '\u00e9'.repeat(limit), '\u{1f642}'.repeat(limit / 2)]) {
      const policy = normalizeTargetPolicy({ protocol: 'managed-target-v1', binding: { ...binding, [field]: value }, grants: [] });
      assert.equal(policy.binding[field], value, `${field} preserves its complete identity`);
    }
    for (const value of ['a'.repeat(limit + 1), '\u00e9'.repeat(limit - 1) + '\u{1f642}', 'value\r', 'value\n', 'value\0'])
      assert.throws(() => normalizeTargetPolicy({ protocol: 'managed-target-v1', binding: { ...binding, [field]: value }, grants: [] }), { code: 'TARGET_POLICY_INVALID' }, field);
  }
  for (const field of ['principal', 'workspace'])
    assert.equal(normalizeTargetPolicy({ protocol: 'managed-target-v1', binding: { ...binding, [field]: 'a'.repeat(201) }, grants: [] }).binding[field].length, 201);
});

test('target origins preserve ordinary IPv6 identity and reject mapped-v4 spellings and zero ports', () => {
  assert.equal(normalizeTargetOrigin('http://[2001:0db8:0:0:0:0:0:1]'), 'http://[2001:db8::1]:80');
  assert.equal(normalizeTargetOrigin('https://[2001:db8::1]'), 'https://[2001:db8::1]:443');
  for (const value of ['https://[::ffff:192.168.1.2]:443', 'https://[::ffff:c0a8:102]:443', 'http://example.test:0'])
    assert.throws(() => normalizeTargetOrigin(value), { code: 'TARGET_POLICY_INVALID' });
});
