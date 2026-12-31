/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { describe, expect, it } from 'vitest';
import { graphThresholdExpression, type GraphAlertOutput } from './metric-graph-alert';

const source: GraphAlertOutput = {
  id: 'a',
  name: 'File size',
  step: 3600,
  provider: 'Greptime-promql',
  expression: 'max by (team, __name__) ({__name__="file_bytes", hertzbeat_workspace_id="home", lane="selected"})',
  unit: 'By'
};
const threshold = (seconds: number, overrides?: Partial<GraphAlertOutput>) =>
  graphThresholdExpression({ ...source, ...overrides }, 'max', seconds, '>=', 0);

describe('ordinary graph threshold windows', () => {
  it('supports the inclusive minute and 730-hour ends at compatible graph steps', () => {
    expect(threshold(59, { step: 1 })).toBeUndefined();
    expect(threshold(60, { step: 60 })).toContain('[60s:60s]');
    expect(threshold(48 * 3600)).toContain('[172800s:3600s]');
    expect(threshold(730 * 3600)).toContain('[2628000s:3600s]');
    expect(threshold(730 * 3600 + 1)).toBeUndefined();
    expect(threshold(3600 - 1)).toBeUndefined();
  });
  it('requires the applied cadence to fit the extended range point budget', () => {
    expect(threshold(1199 * 120, { step: 120 })).toContain('[143880s:120s]');
    expect(threshold(1199 * 120 + 1, { step: 120 })).toBeUndefined();
    expect(threshold(86400, { step: 10 })).toContain('[86400s:10s]');
  });
  it('accepts scoped selector unions including quoted filter text and nested grouping parentheses', () => {
    const branch = '{__name__="file_bytes", hertzbeat_workspace_id="home", lane="outside } or { route"}';
    const alias = branch.replace('lane=', 'region=');
    const grouped = (branches: string[]) => `sum by (team, __name__) ((${branches.join(' or ')}))`;
    const accepted = grouped([branch, `((${alias}) or (${branch}))`]);
    expect(threshold(730 * 3600, { expression: accepted })).toContain(accepted);
    expect(threshold(730 * 3600, { expression: grouped(Array<string>(32).fill(branch)) })).toBeDefined();
    for (const branches of [
      Array<string>(33).fill(branch),
      [branch, alias.replace('file_bytes', 'other_bytes')],
      [branch, alias.replace('home', 'peer')]
    ]) {
      expect(threshold(730 * 3600, { expression: grouped(branches) })).toBeUndefined();
    }
  });

  it('keeps the existing bounds for other providers, compound formulas and bounded native reads', () => {
    for (const overrides of [
      { provider: 'VictoriaMetrics' },
      { expression: '(' + source.expression + ') + 1' },
      { expression: 'sum by (team) (rate(file_bytes[5m]))' },
      { windowRead: { input: { temporalAggregation: 'raw', step: '3600' }, scale: 1, offsetSeconds: 0 } }
    ]) {
      expect(threshold(48 * 3600, overrides)).toBeUndefined();
    }
  });
});
