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
import { isIP } from 'node:net';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { open, realpath } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { normalizeBrowserDnsPolicy } from './browser-egress-dns.mjs';

export const pendingResetProtocol = 'ack-reset-cutover-v1';

const reject = () => { throw Object.assign(new Error('TARGET_POLICY_INVALID'), { code: 'TARGET_POLICY_INVALID' }); };
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const exactKeys = (value, keys) => object(value) && Object.keys(value).every(key => keys.includes(key));
const identity = (value, limit, empty = false) => typeof value === 'string' && (empty || value.length > 0) && value.length <= limit && !/[\r\n\0]/.test(value);

export function normalizeTargetOrigin(value) {
  if (typeof value !== 'string' || value.length > 512) reject();
  let url;
  try { url = new URL(value); } catch { reject(); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || url.pathname !== '/') reject();
  const host = url.hostname.replace(/\.$/, '');
  if (!host || host.includes('%')) reject();
  if (host.startsWith('[') && isIP(normalizeTargetAddress(host.slice(1, -1))) === 4) reject();
  const port = Number(url.port || (url.protocol === 'https:' ? 443 : 80));
  if (port < 1) reject();
  return `${url.protocol}//${host}:${port}`;
}

export function normalizeTargetAddress(value) {
  if (typeof value !== 'string' || !isIP(value) || value.includes('%')) reject();
  if (isIP(value) === 4) return value;
  const canonical = new URL(`http://[${value}]/`).hostname.slice(1, -1);
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(canonical);
  if (!mapped) return canonical;
  const high = parseInt(mapped[1], 16), low = parseInt(mapped[2], 16);
  return `${high >>> 8}.${high & 255}.${low >>> 8}.${low & 255}`;
}

export function normalizeTargetAddresses(values) {
  if (!Array.isArray(values) || values.length > 32) reject();
  return [...new Set(values.map(normalizeTargetAddress))].sort();
}

export function targetAddressSetFingerprint(addresses) {
  return createHash('sha256').update(JSON.stringify(normalizeTargetAddresses(addresses))).digest('hex');
}

export function normalizeTargetPolicy(value) {
  if (!exactKeys(value, ['protocol', 'binding', 'grants', 'protectedAddresses', 'dns']) || value.protocol !== 'managed-target-v1') reject();
  const binding = value.binding;
  const fields = ['principal', 'workspace', 'rootFlowId', 'targetId', 'collectorZone', 'browserSessionId'];
  if (!exactKeys(binding, [...fields, 'revision', 'expiresAt']) ||
      !fields.every(key => identity(binding[key], ['principal', 'workspace'].includes(key) ? 256 : 200, key === 'workspace')) ||
      typeof binding.revision !== 'string' || !/^(0|[1-9][0-9]{0,18})$/.test(binding.revision) ||
      !Number.isSafeInteger(binding.expiresAt) || binding.expiresAt <= Date.now() || binding.expiresAt > Date.now() + 3_600_000) reject();
  if (!Array.isArray(value.grants) || value.grants.length > 64) reject();
  const origins = new Set();
  const grants = value.grants.map(grant => {
    if (!exactKeys(grant, ['origin', 'addresses', 'private']) || typeof grant.private !== 'boolean') reject();
    const origin = normalizeTargetOrigin(grant.origin), addresses = normalizeTargetAddresses(grant.addresses);
    if (origin !== grant.origin || origins.has(origin) || addresses.length === 0) reject();
    origins.add(origin);
    return Object.freeze({ origin, addresses: Object.freeze(addresses), private: grant.private });
  });
  if (value.protectedAddresses !== undefined && (!Array.isArray(value.protectedAddresses) || value.protectedAddresses.length > 256)) reject();
  const protectedAddresses = [...new Set((value.protectedAddresses ?? []).map(normalizeTargetAddress))].sort();
  const canonicalBinding = Object.fromEntries([...fields.map(key => [key, binding[key]]), ['revision', binding.revision], ['expiresAt', binding.expiresAt]]);
  const policy = { protocol: value.protocol, binding: Object.freeze(canonicalBinding), grants: Object.freeze(grants),
    protectedAddresses: Object.freeze(protectedAddresses), ...(value.dns === undefined ? {} : { dns: value.dns }) };
  try { if (Buffer.byteLength(JSON.stringify(policy)) > 96000) reject(); } catch { reject(); }
  return Object.freeze(policy);
}

export function validateInspectTarget(value) {
  if (!object(value) || value.origin !== normalizeTargetOrigin(value.origin) || !['APPROVABLE', 'HARD_DENY', 'UNRESOLVED'].includes(value.eligibility) ||
      typeof value.private !== 'boolean' || !Array.isArray(value.addressClasses) || value.addressClasses.some(item => !['PUBLIC', 'PRIVATE', 'HARD_DENY'].includes(item))) reject();
  const addresses = normalizeTargetAddresses(value.addresses);
  const origin = new URL(value.origin);
  if (JSON.stringify(addresses) !== JSON.stringify(value.addresses) || value.addressSetFingerprint !== targetAddressSetFingerprint(addresses) ||
      value.port !== Number(origin.port || (origin.protocol === 'https:' ? 443 : 80)) || value.addressClasses.length !== addresses.length) reject();
  return value;
}

export function isPublicTarget(value) {
  const target = validateInspectTarget(value);
  return target.eligibility === 'APPROVABLE' && target.addresses.length > 0 && !target.private && target.addressClasses.every(value => value === 'PUBLIC');
}

async function executorConfigBytes(path) {
  if (process.platform === 'win32') {
    const { readWindowsFiles } = await import('./windows-file-trust.mjs');
    const [bytes] = await readWindowsFiles([{ path, operation: 'private-file', limit: 98304 }]);
    return bytes;
  }
  if (!isAbsolute(path ?? '') || await realpath(path) !== path) throw new Error();
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.uid !== process.getuid() || (info.mode & 0o777) !== 0o600 || info.nlink !== 1 || info.size > 98304) throw new Error();
    const buffer = Buffer.alloc(98305);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    if (bytesRead > 98304) throw new Error();
    return buffer.subarray(0, bytesRead);
  } finally { await handle.close(); }
}

export async function readExecutorTargetConfig(path) {
  try {
    const value = JSON.parse((await executorConfigBytes(path)).toString('utf8'));
    if (!exactKeys(value, ['version', 'realm', 'protectedAddresses', 'dns']) || Object.keys(value).length !== 4 || value.version !== 'executor-target-config-v1' ||
        !Array.isArray(value.protectedAddresses) || !value.protectedAddresses.length || value.protectedAddresses.length > 256) throw new Error();
    if (!exactKeys(value.realm, ['id', 'version']) || Object.keys(value.realm).length !== 2 ||
        ![value.realm.id, value.realm.version].every(value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value))) throw new Error();
    const protectedAddresses = value.protectedAddresses.map(value => {
      const address = normalizeTargetAddress(value);
      if (address !== value) throw new Error();
      return address;
    });
    return Object.freeze({ version: value.version, realm: Object.freeze({ id: value.realm.id, version: value.realm.version }), protectedAddresses: Object.freeze([...new Set(protectedAddresses)].sort()),
      dns: normalizeBrowserDnsPolicy(value.dns) });
  } catch { throw Object.assign(new Error('BROWSER_EGRESS_OPERATOR_CONFIG_INVALID'), { code: 'BROWSER_EGRESS_OPERATOR_CONFIG_INVALID' }); }
}
