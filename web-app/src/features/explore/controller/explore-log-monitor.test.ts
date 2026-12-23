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

import { describe, expect, it } from 'vitest';

import { DEFAULT_LOG_ANALYSIS } from '@/platform/perses';
import type { LogExploreQuery } from '../model/explore-query';
import { logMonitorPlan } from './explore-log-monitor';

const logs: LogExploreQuery = {
  signal: 'logs',
  logAggregation: 'fields',
  timeRange: 'last-1h',
  query: 'invoice',
  serviceName: 'checkout',
  serviceNamespace: 'shop',
  environment: 'prod',
  resourceFilter: 'ring="west"',
  searchSyntax: 'structured-v1'
};
const window = { from: 1000, to: 4511 };

describe('log monitor handoff', () => {
  it('preserves every applied population filter and the measured duration without freezing the evaluation clock', () => {
    expect(logMonitorPlan(logs, window)).toEqual({
      version: 1,
      input: {
        search: 'invoice',
        searchSyntax: 'structured-v1',
        serviceName: 'checkout',
        serviceNamespace: 'shop',
        environment: 'prod',
        resourceFilter: 'ring="west"'
      },
      windowMs: 3511,
      comparator: '>',
      threshold: 0
    });
  });

  it('counts the displayed log list after switching back from a measured table', () => {
    const logAnalysis = JSON.stringify({
      ...DEFAULT_LOG_ANALYSIS,
      representation: 'logs',
      measure: { function: 'avg', field: 'attribute:latency' },
      order: 'measure-desc'
    });
    expect(logMonitorPlan({ ...logs, logAnalysis }, window)).toEqual(logMonitorPlan(logs, window));
  });

  it('uses the exact scalar measure and rejects grouped, bucketed, calculated, subquery and self selections', () => {
    const measure = { function: 'avg', field: 'attribute:latency' };
    const analysis = { ...DEFAULT_LOG_ANALYSIS, representation: 'table', measure, order: 'measure-desc' };
    expect(logMonitorPlan({ ...logs, logAnalysis: JSON.stringify(analysis) }, window)).toMatchObject({ measure });
    for (const patch of [
      { logAnalysis: JSON.stringify({ ...analysis, field: 'builtin:serviceName' }) },
      { logAnalysis: JSON.stringify({ ...analysis, representation: 'timeseries' }) },
      { logCalculatedV2: '{}' },
      { logSubquery: '{}' },
      { logAggregation: 'transactions' },
      { source: 'self' }
    ])
      expect(typeof logMonitorPlan({ ...logs, ...patch }, window)).toBe('string');
  });
});
