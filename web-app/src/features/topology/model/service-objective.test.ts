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
import { objectiveDraft, objectiveSettings } from './service-objective-draft';
import {
  metricSelection,
  metricObjectiveValues,
  requestObjectiveValues,
  requestObjectiveWindow,
  uptimeTargetMet
} from './service-objective';

describe('request success objectives', () => {
  it('uses the reported measurement window and supports previously returned counts', () => {
    const day = 86_400_000;
    expect(requestObjectiveWindow(14 * day, 7, { start: 6 * day, end: 13 * day })).toEqual({
      from: 6 * day,
      to: 13 * day
    });
    expect(requestObjectiveWindow(14 * day, 7, {})).toEqual({ from: 7 * day, to: 14 * day });
  });

  it('computes the error budget from the measured population and exact objective', () => {
    expect(requestObjectiveValues(200, 1, 9900)).toEqual({
      good: 199,
      successRate: 0.995,
      budgetRemainingRate: 0.5,
      allowedErrors: 2,
      met: true
    });
    expect(requestObjectiveValues(7, 1, 9900)).toMatchObject({
      allowedErrors: 0,
      met: false
    });
    expect(requestObjectiveValues(200, 4, 9900)).toMatchObject({
      budgetRemainingRate: -1,
      met: false
    });
  });

  it('distinguishes no samples from a measured zero-error objective with no failure budget', () => {
    expect(requestObjectiveValues(0, 0, 10000)).toBeNull();
    expect(requestObjectiveValues(40, 0, 10000)).toEqual({
      good: 40,
      successRate: 1,
      budgetRemainingRate: null,
      allowedErrors: 0,
      met: true
    });
  });
});

describe('monitor uptime objectives', () => {
  it('only judges the target when unknown coverage cannot change the verdict', () => {
    expect(uptimeTargetMet({ upMillis: 120, downMillis: 130, unknownMillis: 50 }, 5000)).toBeUndefined();
    expect(uptimeTargetMet({ upMillis: 120, downMillis: 130, unknownMillis: 50 }, 6000)).toBe(false);
    expect(uptimeTargetMet({ upMillis: 120, downMillis: 130, unknownMillis: 50 }, 4000)).toBe(true);
  });
});

describe('time-slice settings', () => {
  it('requires a threshold and preserves a measured threshold of zero', () => {
    const draft = objectiveDraft({ revision: null, targetBasisPoints: 9900, windowDays: 7, componentId: null });
    const selection = {
      ...draft,
      mode: 'TIME_SLICE' as const,
      slice: { ...draft.slice, metric: { metric: 'latency_seconds', labels: 'path=/' } }
    };
    expect(objectiveSettings(selection)).toBeNull();
    expect(objectiveSettings({ ...selection, slice: { ...selection.slice, threshold: 0 } })).toMatchObject({
      objective: { mode: 'TIME_SLICE', slice: { threshold: 0, periodMinutes: 1, metric: { labels: { path: '/' } } } }
    });
  });
});

describe('rolling objective targets', () => {
  it('serializes independent windows and rejects a duplicate primary window', () => {
    const draft = objectiveDraft({ revision: 1, targetBasisPoints: 9_900, windowDays: 7, componentId: null });
    const additional = [
      { windowDays: 30, target: 99.5 },
      { windowDays: 90, target: 99.75 }
    ];
    expect(objectiveSettings({ ...draft, additional })).toMatchObject({
      additionalTargets: [
        { windowDays: 30, targetBasisPoints: 9_950 },
        { windowDays: 90, targetBasisPoints: 9_975 }
      ]
    });
    expect(objectiveSettings({ ...draft, additional, days: 90 })).toBeNull();
  });
});

describe('metric event objectives', () => {
  it('keeps fractional counter increases and compares the observed error rate to the budget', () => {
    expect(metricObjectiveValues(7.875, 3.375, 7_000)).toEqual({
      good: 7.875,
      successRate: 0.7,
      budgetRemainingRate: 0,
      allowedErrors: 3.375,
      met: true
    });
    expect(metricObjectiveValues(7.875, 0, 10_000)).toMatchObject({
      successRate: 1,
      budgetRemainingRate: null,
      met: true
    });
    expect(metricObjectiveValues(0, 0, 9_000)).toBeNull();
  });

  it('preserves literal label values and rejects ambiguous or service-owned labels', () => {
    expect(metricSelection({ metric: 'requests_total', labels: 'result=zero+a&b=%\nversion=' })).toEqual({
      metric: 'requests_total',
      labels: { result: 'zero+a&b=%', version: '' }
    });
    for (const labels of ['result=pass\nresult=fail', 'service_name=other', 'result']) {
      expect(metricSelection({ metric: 'requests_total', labels })).toBeNull();
    }
  });
});
