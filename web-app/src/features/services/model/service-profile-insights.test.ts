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
import { parseServiceProfileInsights } from './service-profile-insights';

const window = { from: 1000, to: 2000 };
const current = { weightNs: 500_000_000, totalNs: 1_890_000_000, samples: 50, totalSamples: 189 };
const baseline = { weightNs: 0, totalNs: 1_290_000_000, samples: 0, totalSamples: 129 };
const cpu = 'process_cpu:cpu:nanoseconds:cpu:nanoseconds';
const mutex = 'mutex:delay:nanoseconds:contentions:count';
const row = { kind: 'REGEX_COMPILATION', profileType: cpu, frame: 'regexp.Compile', current, baseline };
const data = { start: 1000, end: 2000, coverage: { cpu: 'MEASURED', mutex: 'NO_DATA' }, findings: [row] };

it('retains exact native frame evidence and a measured zero in the preceding window', () => {
  expect(parseServiceProfileInsights(data, window)).toEqual(data);
  const partial = {
    ...data,
    coverage: { cpu: 'PARTIAL', mutex: 'MEASURED' },
    findings: [
      { ...row, kind: 'GARBAGE_COLLECTION', frame: 'runtime.gcDrain', baseline: null },
      { ...row, kind: 'LOCK_CONTENTION', profileType: mutex, frame: 'sync.(*Mutex).Unlock', baseline: null }
    ]
  };
  expect(parseServiceProfileInsights(partial, window)).toEqual(partial);
});

it.each(['UNCONFIGURED', 'NO_DATA', 'UNSUPPORTED', 'LOW_SUPPORT', 'PARTIAL', 'MEASURED'])(
  'preserves empty %s coverage without manufacturing a finding',
  state => {
    const empty = { ...data, coverage: { cpu: state, mutex: state }, findings: [] };
    expect(parseServiceProfileInsights(empty, window)).toEqual(empty);
  }
);

it('accepts a month of native CPU time aggregated across four cores', () => {
  const month = { from: 30 * 86_400_000, to: 60 * 86_400_000 };
  const cpuDayNs = 86_400_000_000_000;
  const current = {
    weightNs: 108 * cpuDayNs,
    totalNs: 120 * cpuDayNs,
    samples: 933_120_000,
    totalSamples: 1_036_800_000
  };
  const heavy = { ...data, start: month.from, end: month.to, findings: [{ ...row, current }] };
  expect(parseServiceProfileInsights(heavy, month)).toEqual(heavy);
});

it('rejects stale or invalid bounds and findings attributed to an unmeasured family', () => {
  for (const response of [
    { ...data, start: 1001 },
    { ...data, end: 1999 },
    { ...data, coverage: { cpu: 'LOW_SUPPORT', mutex: 'MEASURED' } },
    { ...data, coverage: { cpu: 'unknown', mutex: 'NO_DATA' }, findings: [] }
  ]) {
    expect(() => parseServiceProfileInsights(response, window)).toThrow();
  }
  expect(() => parseServiceProfileInsights({ ...data, start: 2000 }, { from: 2000, to: 2000 })).toThrow();
});

it('rejects unusable drilldowns, impossible measurements and empty denominators', () => {
  for (const change of [
    { kind: 'HEAP_SAVINGS' },
    { profileType: mutex },
    { profileType: 'process_cpu:samples:count:cpu:nanoseconds' },
    { frame: ' ' },
    { current: { ...current, weightNs: current.totalNs + 1 } },
    { current: { ...current, samples: current.totalSamples + 1 } },
    { current: { ...current, samples: 0 } },
    { current: { ...current, totalSamples: Number.MAX_SAFE_INTEGER + 1 } },
    { current: { ...current, totalNs: 2 ** 64 } },
    { current: { ...current, weightNs: 0.5 } },
    { baseline: { ...baseline, totalNs: 0 } },
    { baseline: { ...baseline, totalSamples: 0 } },
    { baseline: {} }
  ]) {
    expect(() => parseServiceProfileInsights({ ...data, findings: [{ ...row, ...change }] }, window)).toThrow();
  }
});
