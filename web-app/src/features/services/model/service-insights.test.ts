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

import { buildServiceDeploymentPath } from './services-navigation';
import { describe, expect, it } from 'vitest';
import { parseServiceInsights } from './service-insights';

const scope = { from: 1000, to: 2000 };
const group = { requests: 24, errors: 12, meanLatencyMs: 40 };
const finding = {
  kind: 'ERROR_RATE',
  dimension: 'service.version',
  value: 'v2',
  cohort: group,
  comparison: { ...group, errors: 0 },
  seenAt: 1500,
  traceId: '1'.repeat(32),
  spanId: '2'.repeat(16),
  deployment: { time: 1100, version: 'v2', logUid: 'deploy-2' }
};
const measured = {
  start: scope.from,
  end: scope.to,
  requests: 48,
  comparableGroups: 2,
  totalFindings: 1,
  findings: [finding]
};

describe('service insight response', () => {
  it('preserves a measured cohort, its independent comparison and the linked evidence', () => {
    expect(parseServiceInsights(measured, scope)).toEqual(measured);
    const boundary = { ...measured, findings: [{ ...finding, seenAt: scope.to }] };
    expect(parseServiceInsights(boundary, scope)).toEqual(boundary);
  });
  it('distinguishes no comparison population from two measured groups with no outlier', () => {
    for (const comparableGroups of [0, 2]) {
      const response = { ...measured, comparableGroups, totalFindings: 0, findings: [] };
      expect(parseServiceInsights(response, scope)).toEqual(response);
    }
  });
  it('rejects stale bounds, out-of-window samples and impossible counts', () => {
    expect(() => parseServiceInsights({ ...measured, end: 2001 }, scope)).toThrow();
    for (const row of [
      { ...finding, seenAt: 2001 },
      { ...finding, traceId: 'invalid' },
      { ...finding, spanId: '0'.repeat(16) },
      { ...finding, cohort: { ...group, errors: 25 } },
      { ...finding, comparison: { ...group, requests: 25 } }
    ]) {
      expect(() => parseServiceInsights({ ...measured, findings: [row] }, scope)).toThrow();
    }
  });
});

it('does not open an unfiltered log result when the deployment has no valid record ID', () => {
  const scope = { start: 1000, end: 3000, observed: true, serviceName: 'checkout' };
  for (const logUid of [null, '', '?invalid', 'x'.repeat(129)]) {
    expect(buildServiceDeploymentPath(scope, { time: 1150, logUid })).toBeUndefined();
  }
});
