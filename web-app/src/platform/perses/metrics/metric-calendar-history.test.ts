/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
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
import { calendarHistoryWindows } from './metric-calendar-history';
import { parseQueryFormula } from '@/shared/query-context/query-formula';

function segments(from: string, to: string, unit: 'd' | 'w' | 'mo', timeZone = 'America/New_York', amount = 1) {
  return calendarHistoryWindows({ from: Date.parse(from), to: Date.parse(to) }, { unit, amount, timeZone }).map(
    part => [new Date(part.from).toISOString(), new Date(part.to).toISOString(), part.seconds]
  );
}

it('aligns each occurrence of a repeated display hour with the same wall time on the preceding day', () => {
  expect(segments('2026-11-01T05:15:00Z', '2026-11-01T07:30:00Z', 'd')).toEqual([
    ['2026-11-01T05:15:00.000Z', '2026-11-01T05:59:59.999Z', 86400],
    ['2026-11-01T06:00:00.000Z', '2026-11-01T07:30:00.000Z', 90000]
  ]);
});

it('leaves the missing historical spring-forward hour empty without losing its neighbors', () => {
  expect(segments('2026-03-09T05:15:00Z', '2026-03-09T07:15:00Z', 'd')).toEqual([
    ['2026-03-09T05:15:00.000Z', '2026-03-09T05:59:59.999Z', 82800],
    ['2026-03-09T06:00:00.000Z', '2026-03-09T06:59:59.999Z', null],
    ['2026-03-09T07:00:00.000Z', '2026-03-09T07:15:00.000Z', 86400]
  ]);
});

it('resolves an ambiguous historical hour using the display offset when it occurs twice', () => {
  expect(segments('2026-11-02T06:20:00Z', '2026-11-02T06:55:00Z', 'd')).toEqual([
    ['2026-11-02T06:20:00.000Z', '2026-11-02T06:55:00.000Z', 86400]
  ]);
});

it('clamps the day of month separately for every visible date, including a leap February', () => {
  expect(segments('2024-03-29T12:00:00Z', '2024-03-31T12:00:00Z', 'mo', 'UTC')).toEqual([
    ['2024-03-29T12:00:00.000Z', '2024-03-29T23:59:59.999Z', 29 * 86400],
    ['2024-03-30T00:00:00.000Z', '2024-03-30T23:59:59.999Z', 30 * 86400],
    ['2024-03-31T00:00:00.000Z', '2024-03-31T12:00:00.000Z', 31 * 86400]
  ]);
});

it('keeps fortnight comparisons and half-hour daylight changes at their actual local times', () => {
  expect(segments('2026-10-05T04:00:00Z', '2026-10-05T05:00:00Z', 'w', 'Australia/Lord_Howe', 2)).toEqual([
    ['2026-10-05T04:00:00.000Z', '2026-10-05T05:00:00.000Z', 14 * 86400 - 1800]
  ]);
});

it('recognizes a quoted calendar interval and IANA zone only in metric formulas', () => {
  const expr = 'calendar_shift(a+b, "-2w", "Australia/Lord_Howe")';
  expect(parseQueryFormula(expr, 'metrics')).toMatchObject({
    references: ['a', 'b'],
    ast: { kind: 'calendar', shift: { amount: 2, unit: 'w', timeZone: 'Australia/Lord_Howe' } }
  });
  expect(() => parseQueryFormula(expr)).toThrow();
  for (const args of [
    '"1d","UTC"',
    '"-0d","UTC"',
    '"-1m","UTC"',
    '"-2d","Mars/Nowhere"',
    '"-1mo","+05:30"',
    '-1,"UTC"'
  ]) {
    expect(() => parseQueryFormula('calendar_shift(a,' + args + ')', 'metrics')).toThrow();
  }
});
