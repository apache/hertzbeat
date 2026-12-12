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
import { expect, it } from 'vitest';
import {
  canDecideDomain,
  canonicalDomainOrigin,
  domainRuleRows,
  domainFailureKey,
  isCanonicalDomainOrigin,
  visibleDomainPending,
  type DomainApprovals
} from './domain-policy';

const now = 1900000000000;
it('renders the fixed WebSocket restriction as an unsupported requirement', () => {
  expect(domainFailureKey({ kind: 'blocked', code: 'BROWSER_TARGET_WEBSOCKET_UNSUPPORTED' })).toBe(
    'browserDomain.errors.websocket'
  );
});
const pending = {
  requestId: 'request',
  origin: 'https://identity.example:443',
  targetId: 'browser-1',
  kind: 'DOCUMENT' as const,
  navigation: 'POPUP' as const,
  resourceType: null,
  addresses: ['8.8.8.8'],
  port: 443,
  addressSetFingerprint: 'a'.repeat(64),
  executorZone: 'main-default-collector',
  eligibility: 'APPROVABLE' as const,
  canPersist: false,
  expiresAt: now + 1000
};
const ready: DomainApprovals = {
  status: 'READY',
  capability: 'VERIFIED',
  code: 'BROWSER_DOMAIN_APPROVAL_REQUIRED',
  expiresAt: now + 2000,
  policyRevision: '1',
  pending: [pending]
};

it('requires saved Flow eligibility for permanent choices and keeps denies available for hard/unresolved evidence', () => {
  expect(canDecideDomain(ready, pending, now, 'ALWAYS_ALLOW')).toBe(false);
  expect(canDecideDomain(ready, { ...pending, canPersist: true }, now, 'ALWAYS_ALLOW')).toBe(true);
  for (const eligibility of ['HARD_DENY', 'UNRESOLVED'] as const)
    expect(canDecideDomain(ready, { ...pending, eligibility }, now, 'SESSION_ALLOW')).toBe(false);
});
it('bounds and deduplicates target evidence without extending expiry or hiding restrictive classifications', () => {
  const duplicate = {
    ...pending,
    requestId: 'next',
    expiresAt: pending.expiresAt + 500,
    eligibility: 'HARD_DENY' as const,
    canPersist: true
  };
  const rows = visibleDomainPending({ ...ready, pending: [pending, duplicate] }, now);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    requestId: 'next',
    eligibility: 'HARD_DENY',
    expiresAt: pending.expiresAt,
    canPersist: false
  });
  expect(visibleDomainPending(ready, now, new Set([pending.requestId]))).toEqual([]);
  expect(
    visibleDomainPending(
      { ...ready, pending: Array.from({ length: 40 }, (_, index) => ({ ...pending, targetId: `target-${index}` })) },
      now
    )
  ).toHaveLength(32);
});

it('admits only a current verified pending navigation inside both deadlines', () => {
  expect(canDecideDomain(ready, pending, now)).toBe(true);
  expect(canDecideDomain(ready, pending, pending.expiresAt)).toBe(false);
  expect(canDecideDomain({ ...ready, expiresAt: now }, pending, now)).toBe(false);
});

it('normalizes form origins without converting target URLs into grants', () => {
  expect(canonicalDomainOrigin('HTTPS://IDENTITY.Example/')).toBe('https://identity.example:443');
  expect(canonicalDomainOrigin('https://identity.example.')).toBe('https://identity.example:443');
  expect(isCanonicalDomainOrigin('https://identity.example.:443')).toBe(false);
  expect(isCanonicalDomainOrigin('http://[0:0:0:0:0:0:0:1]:8080')).toBe(true);
  expect(isCanonicalDomainOrigin('HTTPS://IDENTITY.Example/')).toBe(false);
});
it.each([
  'https://identity.example/callback?code=synthetic',
  'https://identity.example./callback?code=synthetic',
  'https://user:synthetic@identity.example',
  'https://identity.example:0',
  'https://identity.example:65536',
  'http://0x',
  'http://127.1',
  'http://0177.0.0.1',
  'https://%65xample.com',
  'javascript:alert(1)',
  'https://identity.example/#synthetic',
  'https://*.example',
  'https://empty..example',
  'https://identity.example..',
  'https://identity..example.',
  'https://.identity.example.',
  'https://xn--.example.',
  'http://127.1.',
  'http://0177.0.0.1.',
  'http://0x.',
  'https://bad_label.example',
  'https://[::ffff:127.0.0.1]'
])('rejects unsafe origin input %s', value => {
  expect(canonicalDomainOrigin(value)).toBeUndefined();
  expect(isCanonicalDomainOrigin(value)).toBe(false);
});
it.each(['UNVERIFIED', 'HARD_DENY'] as const)('never offers a decision for %s egress', capability => {
  expect(canDecideDomain({ ...ready, capability }, pending, now)).toBe(false);
});
it.each(['WAITING', 'UNSUPPORTED'] as const)('does not treat %s as a live prompt', status => {
  expect(canDecideDomain({ ...ready, status }, pending, now)).toBe(false);
});
it('projects only explicit server rules without suffix expansion or invented records', () => {
  expect(domainRuleRows({ revision: 0, origins: {} })).toEqual([]);
  expect(
    domainRuleRows({
      revision: 1,
      origins: { 'https://child.identity.example:443': 'DENY', 'https://identity.example:443': 'ALLOW' }
    })
  ).toEqual(
    expect.arrayContaining([
      { origin: 'https://child.identity.example:443', decision: 'DENY' },
      { origin: 'https://identity.example:443', decision: 'ALLOW' }
    ])
  );
});

it.each(['https://identity.example.', 'HTTPS://IDENTITY.Example.:443/'])(
  'folds only a legal single DNS root dot into permission identity for %s',
  value => {
    expect(canonicalDomainOrigin(value)).toBe('https://identity.example:443');
    expect(canonicalDomainOrigin('https://identity.example')).toBe('https://identity.example:443');
    expect(canonicalDomainOrigin('https://child.identity.example.')).toBe('https://child.identity.example:443');
    expect(canonicalDomainOrigin('https://identity.example.:8443')).toBe('https://identity.example:8443');
  }
);

it.each(['HARD_DENY', 'UNRESOLVED'] as const)('allows only current verified explicit denies for %s', eligibility => {
  const item = { ...pending, eligibility };
  expect(canDecideDomain(ready, item, now, 'DENY_RUN')).toBe(true);
  expect(canDecideDomain(ready, item, now, 'DENY_ALWAYS')).toBe(false);
  expect(canDecideDomain(ready, { ...item, canPersist: true }, now, 'DENY_ALWAYS')).toBe(true);
  expect(canDecideDomain(ready, { ...item, canPersist: true }, now, 'ALWAYS_ALLOW')).toBe(false);
  expect(canDecideDomain(ready, item, item.expiresAt, 'DENY_RUN')).toBe(false);
  expect(canDecideDomain({ ...ready, capability: 'UNVERIFIED' }, item, now, 'DENY_RUN')).toBe(false);
});
