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
import { errorOutliers, outlierRows } from './log-error-outliers';
import { patternAnomalies } from './log-pattern-anomalies';
import type { LogRow } from './explore-signal-contract';

const window = { from: 1000, to: 2000 };
function events(count: number, ms: number, body: string, severityNumber = 9, version = 'stable'): LogRow[] {
  return Array.from({ length: count }, (_, i) => ({
    logRecordUid: `row-${ms}-${i}`,
    timeUnixNano: String(ms * 1_000_000 + i),
    observedTimeUnixNano: null,
    severityNumber,
    severityText: null,
    body,
    attributes: null,
    droppedAttributesCount: null,
    traceId: null,
    spanId: null,
    traceFlags: 0,
    resource: { 'service.name': 'journal', 'service.version': version },
    resourceSchemaUrl: null,
    instrumentationScope: null,
    scopeSchemaUrl: null
  }));
}

it('separates regular errors from an emerging warning and a rising error, with exact recent members', () => {
  const regular = (ms: number) => events(24, ms, 'duplicate ledger key', 17);
  const before = [...regular(1100), ...events(2, 1110, 'repair failed', 17), ...events(94, 1150, 'read')];
  const warning = events(36, 1500, 'order 42 missing', 13);
  const errors = events(36, 1750, 'repair failed', 17);
  const after = [...regular(1650), ...warning, ...errors, ...events(24, 1800, 'read')];
  const result = patternAnomalies([...before, ...after], window);
  expect([result.earlier, result.later]).toEqual([120, 120]);
  expect(result.findings.map(f => [f.group.template, f.before, f.rows.length]).sort()).toEqual([
    ['order ? missing', 0, 36],
    ['repair failed', 2, 36]
  ]);
  expect(result.findings.find(f => f.before === 2)?.rows).toEqual(errors);
});

it('requires exposure in both halves, rising counts and a rising fraction of traffic', () => {
  const earlier = events(20, 1001, 'already leased', 17);
  const later = events(20, 1600, 'already leased', 17);
  const good = events(100, 1100, 'read');
  expect(patternAnomalies([...earlier, ...good, ...later], window).findings).toEqual([]);
  expect(
    patternAnomalies([...earlier, ...good, ...later, ...later, ...events(200, 1800, 'read')], window).findings
  ).toEqual([]);
  expect(patternAnomalies(later, window)).toMatchObject({ comparable: false, findings: [] });
});

it('compares each tag to its complement and shows shares over all matching logs and errors', () => {
  const bad = events(36, 1650, 'missing table', 17, 'canary');
  const all = [
    ...bad,
    ...events(36, 1200, 'read', 9, 'canary'),
    ...events(48, 1250, 'duplicate', 17),
    ...events(120, 1350, 'read')
  ];
  const result = errorOutliers(all);
  expect(result).toMatchObject({
    errors: 84,
    classified: 240,
    findings: [{ field: 'resource:service.version', value: 'canary', logs: 72, errors: 36 }]
  });
  expect(outlierRows(all, result.findings[0]!)).toEqual(bad);
  const unknown = events(8, 1250, 'unknown', 0, 'canary');
  expect(errorOutliers([...all, ...unknown])).toMatchObject({
    classified: 240,
    errors: 84,
    findings: [{ logs: 80, errors: 36 }]
  });
});

it('keeps equal-rate and sparse groups quiet and never treats unknown severities as successful', () => {
  const half = (v: string) => [...events(24, 1250, 'busy', 17, v), ...events(36, 1350, 'read', 9, v)];
  expect(errorOutliers([...half('a'), ...half('b')])).toMatchObject({ comparable: 2, findings: [] });
  expect(errorOutliers([...events(20, 1100, 'bad', 17, 'a'), ...events(50, 1200, 'unknown', 0, 'b')])).toMatchObject({
    comparable: 0,
    findings: []
  });
});

it('excludes internal ingestion-batch identities from operator tag hypotheses', () => {
  const samples = [
    ...events(36, 1500, 'missing table', 17, 'canary'),
    ...events(36, 1100, 'read', 9, 'canary'),
    ...events(48, 1250, 'duplicate', 17),
    ...events(120, 1300, 'read')
  ].map((row, i) => ({ ...row, attributes: { 'hertzbeat.ingest_id': 'batch-' + (i % 4) } }));
  expect(errorOutliers(samples)).toMatchObject({
    comparable: 2,
    findings: [{ field: 'resource:service.version', value: 'canary' }]
  });
});

it('groups by the classified OTLP severity and preserves the original severity text in evidence', () => {
  const messages = [...events(18, 1500, 'dispatch failed', 17), ...events(18, 1600, 'dispatch failed', 13)].map(
    row => ({ ...row, severityText: 'alert' })
  );
  const result = patternAnomalies([...events(36, 1010, 'read'), ...messages], window);
  expect(result.findings.map(f => f.group.dimensions[1]).sort()).toEqual(['ERROR', 'WARN']);
  expect(result.findings.flatMap(f => f.rows).every(row => row.severityText === 'alert')).toBe(true);
});

it('detects a sudden rise in an error-only search for one pattern', () => {
  const rows = [...events(16, 1100, 'journal is locked', 17), ...events(56, 1600, 'journal is locked', 17)];
  expect(patternAnomalies(rows, window).findings).toMatchObject([
    { before: 16, group: { template: 'journal is locked' } }
  ]);
});

it('keeps sources separate when identical messages move between ingestion sources', () => {
  const cameFrom = (source: string, time: number) =>
    events(36, time, 'replica rejected', 17).map(row => ({ ...row, attributes: { source } }));
  const rows = [
    ...cameFrom('journal', 1100),
    ...cameFrom('receiver', 1500),
    ...events(60, 1050, 'ready'),
    ...events(60, 1550, 'ready')
  ];
  const findings = patternAnomalies(rows, window).findings;
  expect(findings).toHaveLength(1);
  expect(findings[0]?.before).toBe(0);
  expect(findings[0]?.rows.every(row => row.attributes?.source === 'receiver')).toBe(true);
});
