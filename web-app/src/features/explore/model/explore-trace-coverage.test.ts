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
import { sharedTraceCoverage } from './explore-trace-coverage';

const data = {
  state: 'ready',
  population: 'matched_traces',
  window: { start: 1000, end: 2000, endExclusive: false },
  coverage: { mode: 'bounded', rowLimit: 10, scannedRows: 10, truncated: false }
} as const;
const ready = { state: 'ready', data } as const;

it('keeps one scan note on the results even with the filter rail hidden', () => {
  expect(sharedTraceCoverage(ready, ready, structuredClone(ready))).toEqual({ facets: true, trend: true });
  expect(sharedTraceCoverage(ready, ready)).toEqual({ facets: true, trend: false });
  expect(sharedTraceCoverage(ready, { state: 'idle' }, ready)).toEqual({ facets: true, trend: false });
});
it.each(['permission', 'idle', 'loading', 'error'] as const)(
  'never relies on a %s read to qualify another count',
  state => {
    const retained = { ...ready, state };
    expect(sharedTraceCoverage(ready, retained, retained)).toEqual({ facets: false, trend: false });
    expect(sharedTraceCoverage(retained, retained, ready)).toEqual({ facets: false, trend: false });
  }
);
it.each([
  { ...data, population: 'matched_spans' as const },
  { ...data, window: { ...data.window, start: 999 } },
  { ...data, window: { ...data.window, end: 2001 } },
  { ...data, window: { ...data.window, endExclusive: true } },
  { ...data, coverage: { ...data.coverage, rowLimit: 11 } },
  { ...data, coverage: { ...data.coverage, scannedRows: 9 } },
  { ...data, coverage: { ...data.coverage, truncated: true } },
  { ...data, state: 'unavailable' as const, coverage: null }
])('keeps separate notes for different evidence %#', next => {
  expect(sharedTraceCoverage(ready, { state: 'ready', data: next }, ready)).toEqual({ facets: true, trend: false });
  expect(sharedTraceCoverage(ready, { state: 'ready', data: next })).toEqual({ facets: false, trend: false });
});
