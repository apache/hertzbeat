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
import { groupLogPatterns, patternValueCounts, patternRowsForValue } from './explore-log-patterns';
import { patternDimensionLabel } from './log-pattern-fields';
import type { LogRow } from './explore-signal-contract';

const row = (body: LogRow['body'], service: string, severity: string, uid: string): LogRow => ({
  logRecordUid: uid,
  timeUnixNano: '1790143011000000000',
  observedTimeUnixNano: null,
  severityNumber: 9,
  severityText: severity,
  body,
  attributes: null,
  droppedAttributesCount: null,
  traceId: null,
  spanId: null,
  traceFlags: null,
  resource: { 'service.name': service },
  resourceSchemaUrl: null,
  instrumentationScope: null,
  scopeSchemaUrl: null
});

it('groups only sampled string messages and retains exact members and service/status boundaries', () => {
  const result = groupLogPatterns(
    [
      row('payment 123 failed', 'checkout', 'ERROR', 'a'),
      row('payment 456 failed', 'checkout', 'ERROR', 'b'),
      row('payment 789 failed', 'billing', 'ERROR', 'c'),
      row('payment 789 failed', 'checkout', 'INFO', 'd'),
      row({ message: 'payment 999 failed' }, 'checkout', 'ERROR', 'e')
    ],
    12
  );
  expect(result.sampled).toBe(5);
  expect(result.total).toBe(12);
  expect(result.excluded).toBe(1);
  expect(result.groups).toHaveLength(3);
  expect(result.groups[0]).toMatchObject({ template: 'payment ? failed', dimensions: ['checkout', 'ERROR'] });
  expect(result.groups[0]?.rows.map(item => item.logRecordUid)).toEqual(['a', 'b']);
});

it('does not invent groups for empty samples', () => {
  expect(groupLogPatterns([], 0)).toMatchObject({ sampled: 0, total: 0, excluded: 0, groups: [] });
});

it('keeps distinct severity numbers separate when OTLP severityText is absent', () => {
  const info = { ...row('task 1 failed', 'checkout', 'INFO', 'a'), severityText: null, severityNumber: 9 };
  const error = { ...row('task 2 failed', 'checkout', 'ERROR', 'b'), severityText: null, severityNumber: 17 };
  expect(groupLogPatterns([info, error], 2).groups).toHaveLength(2);
});

it('keeps enriched service_name identities separate when service.name is absent', () => {
  const checkout = { ...row('task 1 failed', 'checkout', 'ERROR', 'a'), resource: { service_name: 'checkout' } };
  const billing = { ...row('task 2 failed', 'billing', 'ERROR', 'b'), resource: { service_name: 'billing' } };
  expect(groupLogPatterns([checkout, billing], 2).groups).toHaveLength(2);
});

it('counts positions independently and distinguishes literal question marks', () => {
  const rows = ['order 01 status=paid', 'order 02 status=paid', 'order 01 status=pending', 'order ? status=paid'].map(
    (body, i) => row(body, 'orders', 'INFO', String(i))
  );
  const { groups } = groupLogPatterns(rows, 12);
  expect(groups).toHaveLength(2);
  const group = groups[0]!;
  expect(group.parts).toEqual(['order ', ' status=', '']);
  expect(patternValueCounts(group, 0)).toEqual([
    ['01', 2],
    ['02', 1]
  ]);
  expect(patternValueCounts(group, 1)).toEqual([
    ['paid', 2],
    ['pending', 1]
  ]);
  expect(patternRowsForValue(group, 0, '01').map(r => r.logRecordUid)).toEqual(['0', '2']);
});

it('discovers varying words with common anchors regardless of order', () => {
  const rows = ['worker alice started job', 'worker bob started job', 'isolated failure'].map((body, i) =>
    row(body, 'orders', 'INFO', String(i))
  );
  for (const sample of [rows, [...rows].reverse()]) {
    const { groups } = groupLogPatterns(sample, 3);
    expect(groups.map(g => g.template)).toEqual(['worker ? started job', 'isolated failure']);
    expect(patternValueCounts(groups[0]!, 0)).toEqual([
      ['alice', 1],
      ['bob', 1]
    ]);
  }
});

it('uses the selected literal field and groups typed values separately, including missing', () => {
  const rows = [1, '1', false, null].map((zone, i) => ({
    ...row('unchanged', 'svc', 'INFO', String(i)),
    attributes: { 'event.label': i === 3 ? null : 'job ' + i, zone: zone },
    resource: { zone: 'sibling' }
  }));
  const result = groupLogPatterns(rows, 4, { source: 'attribute:event.label', groupBy: ['attribute:zone'] });
  expect(result.excluded).toBe(1);
  expect(result.groups.map(g => g.dimensions[0])).toEqual(expect.arrayContaining([1, '1', false]));
  expect(groupLogPatterns(rows, 4, { source: 'body', groupBy: [] }).groups[0]!.rows).toEqual(rows);
});

it('joins learned and lexical slots with the same literals in original sample order', () => {
  const rows = ['worker alice started job', 'worker 42 started job', 'worker bob started job'].map((body, i) =>
    row(body, 'orders', 'INFO', String(i))
  );
  const { groups } = groupLogPatterns(rows, 3);
  expect(groups).toHaveLength(1);
  expect(groups[0]!.rows).toEqual(rows);
  expect(patternValueCounts(groups[0]!, 0)).toEqual([
    ['42', 1],
    ['alice', 1],
    ['bob', 1]
  ]);
});

it('keeps quoted values including spaces and escaped text in a single position', () => {
  const rows = [`worker 'east zone' ready`, `worker 'west zone' ready`].map((body, i) =>
    row(body, 'orders', 'INFO', String(i))
  );
  const group = groupLogPatterns(rows, 2).groups[0]!;
  expect(group.template).toBe('worker ? ready');
  expect(patternValueCounts(group, 0)).toEqual([
    ["'east zone'", 1],
    ["'west zone'", 1]
  ]);
});

it('can distinguish a literal question mark from a variable with the same rendered template', () => {
  const rows = ['code ? failed', 'code 7 failed'].map((s, i) => row(s, 'orders', 'INFO', String(i)));
  const { groups } = groupLogPatterns(rows, 2);
  expect(new Set(groups.map(group => group.key)).size).toBe(2);
  expect(groups.map(g => g.parts.length).sort()).toEqual([1, 2]);
});

it('labels typed and missing grouping values distinctly', () => {
  expect([1, '1', false, 'false', null, '—', '', 'east'].map(patternDimensionLabel)).toEqual([
    '1',
    '"1"',
    'false',
    '"false"',
    '—',
    '"—"',
    '""',
    'east'
  ]);
});
