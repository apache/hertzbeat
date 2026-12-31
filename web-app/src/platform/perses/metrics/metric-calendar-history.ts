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
import type { ExactTimeWindow } from '@/shared/query-context';
import type { MetricCalendarShift } from '@/shared/query-context/metric-calendar-shift';
import { dayMillis, dayStart, metricCalendarClock } from './metric-calendar-clock';

export type MetricHistoryWindow = ExactTimeWindow & { seconds: number | null };
type Clock = ReturnType<typeof metricCalendarClock>;

function previousDay(day: number, { amount, unit }: MetricCalendarShift) {
  if (unit !== 'mo') return day - amount * (unit === 'w' ? 7 : 1) * dayMillis;
  const date = new Date(day);
  const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - amount + 1, 0));
  last.setUTCDate(Math.min(date.getUTCDate(), last.getUTCDate()));
  return last.getTime();
}

function historySeconds(stamp: number, shift: MetricCalendarShift, clock: Clock) {
  const offset = clock.offsetAt(stamp);
  const wall = stamp + offset;
  const prior = previousDay(dayStart(wall), shift);
  if (!Number.isFinite(prior) || prior < -2 * dayMillis) return null;
  const options = clock.instants(prior + wall - dayStart(wall));
  const actual = options.find(time => clock.offsetAt(time) === offset) ?? options[0];
  return actual !== undefined && actual >= 0 ? (stamp - actual) / 1000 : null;
}

function wallBoundaries(day: number, target: number, clock: Clock) {
  const walls = [day];
  if (Number.isFinite(target) && target >= -2 * dayMillis) {
    // Historical gaps and overlaps can begin or end during an otherwise ordinary display day.
    const cuts = clock.localTransitions(target).flatMap(t => [t.at + t.before, t.at + t.after]);
    if (Math.abs(target) <= dayMillis) cuts.push(clock.offsetAt(0));
    for (const cut of cuts) if (cut >= target && cut < target + dayMillis) walls.push(day + cut - target);
  }
  return walls.flatMap(wall => clock.instants(wall));
}

/** Inclusive chart segments with a constant elapsed offset to the same historical local time. */
export function calendarHistoryWindows(
  window: ExactTimeWindow,
  shift: MetricCalendarShift,
  clock = metricCalendarClock(shift.timeZone)
): MetricHistoryWindow[] {
  const cuts = new Set([window.from, window.to + 1]);
  for (let day = dayStart(window.from) - dayMillis; day <= dayStart(window.to) + dayMillis; day += dayMillis) {
    const bounds = wallBoundaries(day, previousDay(day, shift), clock);
    for (const change of clock.utcDay(day).changes) bounds.push(change.at);
    for (const at of bounds) if (at > window.from && at <= window.to) cuts.add(at);
  }
  const bounds = [...cuts].sort((a, b) => a - b);
  const segments: MetricHistoryWindow[] = [];
  for (let index = 0; index < bounds.length - 1; index++) {
    const from = bounds[index]!,
      to = bounds[index + 1]! - 1;
    const seconds = historySeconds(from, shift, clock);
    const prior = segments.at(-1);
    if (prior && prior.seconds === seconds) prior.to = to;
    else segments.push({ from, to, seconds });
  }
  return segments;
}
