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
export const dayMillis = 86_400_000;
export const dayStart = (stamp: number) => Math.floor(stamp / dayMillis) * dayMillis;

type Transition = { at: number; before: number; after: number };
type ClockDay = { offsets: number[]; changes: Transition[] };

/** Resolve both instants of an overlapping wall time and neither for a missing one. */
export function metricCalendarClock(timeZone: string) {
  const formatter = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' });
  const days = new Map<number, ClockDay>();
  function offsetAt(stamp: number) {
    const name = formatter.formatToParts(stamp).find(part => part.type === 'timeZoneName')?.value;
    if (name === 'GMT') return 0;
    const offset = /^GMT([+-])(\d\d):(\d\d)(?::(\d\d))?$/u.exec(name ?? '');
    if (!offset) throw new RangeError('Invalid time zone offset');
    const seconds = Number(offset[2]) * 3600 + Number(offset[3]) * 60 + Number(offset[4] ?? 0);
    return seconds * (offset[1] === '-' ? -1000 : 1000);
  }
  function utcDay(start: number) {
    const cached = days.get(start);
    if (cached) return cached;
    const before = offsetAt(start - 1);
    const after = offsetAt(start + dayMillis - 1);
    const changes: Transition[] = [];
    if (before !== after) {
      let low = start,
        high = start + dayMillis - 1;
      while (low < high) {
        const mid = low + Math.floor((high - low) / 2);
        if (offsetAt(mid) === before) low = mid + 1;
        else high = mid;
      }
      changes.push({ at: low, before, after });
    }
    const value = { offsets: before === after ? [before] : [before, after], changes };
    days.set(start, value);
    return value;
  }
  function adjacentDays(wall: number) {
    const day = dayStart(wall);
    return [utcDay(day - dayMillis), utcDay(day), utcDay(day + dayMillis)];
  }
  function instants(wall: number) {
    const offsets = new Set(adjacentDays(wall).flatMap(day => day.offsets));
    return [...offsets]
      .map(offset => wall - offset)
      .filter(instant => instant + offsetAt(instant) === wall)
      .sort((a, b) => a - b);
  }
  return {
    offsetAt,
    utcDay,
    instants,
    localTransitions: (wall: number) => adjacentDays(wall).flatMap(day => day.changes)
  };
}
