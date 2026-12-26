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
import { issueListSchema, issueDetailSchema } from '../model/log-error-issues';
import { issueScopePath } from './log-issue-scope';
import { issueReadPath, issueLifecyclePath } from './log-error-issues';

it('pins the applied log population and keeps issue filtering separate from record search', () => {
  const scope = issueScopePath(
    {
      signal: 'logs',
      timeRange: 'last-30m',
      windowMode: 'preset',
      serviceName: 'invoice',
      serviceNamespace: 'billing',
      environment: 'local',
      source: 'self',
      collectorId: 'west',
      query: '@kind:crash',
      searchSyntax: 'structured-v1'
    },
    { from: 1000, to: 2000 }
  );
  const url = new URL(issueReadPath(scope, { release: '2.0', filter: 'missing', order: 'users' }, 1), 'http://local');
  expect(Object.fromEntries(url.searchParams)).toMatchObject({
    start: '1000',
    end: '2000',
    serviceName: 'invoice',
    serviceNamespace: 'billing',
    environment: 'local',
    source: 'self',
    search: '@kind:crash',
    collectorId: 'west',
    filter: 'missing',
    release: '2.0',
    order: 'users',
    page: '1'
  });
  expect(url.searchParams.has('pageSize')).toBe(false);
  expect(issueReadPath(scope, { release: '2.0', filter: 'missing', order: 'count' }, 0, 'id')).toContain(
    '/error-issues/id?'
  );
});

it('rejects invented impact and requires a resolvable identity for a clickable occurrence', () => {
  const id = '0855b683-4d32-4ce5-8b3c-614755d1234f';
  const group = {
    id,
    service: 'invoice',
    type: 'Error',
    message: 'missing',
    frame: null,
    explicitFingerprint: 'exact',
    occurrences: 2,
    firstNs: '1000001',
    lastNs: '1000002',
    users: { unique: 1, unidentified: 2 },
    sessions: { unique: 0, unidentified: 2 }
  };
  expect(
    issueListSchema.safeParse({ state: 'ready', errors: 2, ungrouped: 0, matchedIssues: 1, items: [group] }).success
  ).toBe(false);
  expect(
    issueListSchema.safeParse({ state: 'over_budget', errors: 0, ungrouped: 0, matchedIssues: 0, items: [] }).success
  ).toBe(false);
  const page = { state: 'ready', id, occurrences: 1 };
  const sample = { uid: null, nanos: '1000001', release: null, message: 'missing' };
  expect(issueDetailSchema.safeParse({ ...page, items: [{ ...sample, destination: 'unresolved' }] }).success).toBe(
    true
  );
  expect(issueDetailSchema.safeParse({ ...page, items: [{ ...sample, destination: 'ready' }] }).success).toBe(false);
});

it('preserves the raw scope, filters excluded groups before paging and routes lifecycle writes by source', () => {
  const filters = { release: '2', filter: 'crash', order: 'users', excluded: true } as const;
  const scope = '/api/logs/error-issues?source=self&serviceName=invoice&start=10&end=20';
  expect(new URL(issueReadPath(scope, filters, 1), 'http://local').searchParams.get('visibility')).toBe('excluded');
  expect(issueReadPath(scope, filters, 1, 'id')).not.toContain('visibility');
  expect(issueLifecyclePath(scope, 'id', 1)).toBe('/api/logs/error-issues/id/lifecycle?page=1&source=self');
});

it('exposes zero contributors only for an excluded issue with no contributing timestamp', () => {
  const group = {
    id: '0855b683-4d32-4ce5-8b3c-614755d1234f',
    service: 'invoice',
    type: 'Error',
    message: 'closed',
    frame: null,
    explicitFingerprint: null,
    firstNs: null,
    lastNs: null,
    users: { unique: 0, unidentified: 0 },
    sessions: { unique: 0, unidentified: 0 },
    occurrences: 0,
    status: 'excluded'
  };
  const view = { state: 'ready', errors: 1, ungrouped: 0, matchedIssues: 1, items: [group] };
  expect(issueListSchema.safeParse(view).success).toBe(true);
  expect(issueListSchema.safeParse({ ...view, items: [{ ...group, status: 'open' }] }).success).toBe(false);
  expect(issueListSchema.safeParse({ ...view, items: [{ ...group, firstNs: '1000' }] }).success).toBe(false);
});
