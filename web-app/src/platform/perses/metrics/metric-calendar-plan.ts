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
import type { MetricFormulaNode } from './metric-formula';
import { calendarHistoryWindows } from './metric-calendar-history';
import type { metricCalendarClock } from './metric-calendar-clock';

export type CalendarPart = { range: ExactTimeWindow; seconds: number };
export type CalendarRead = CalendarPart & { source: string };
export type CalendarInput = { refId: string; reads: CalendarRead[] };
export type CalendarBinding = {
  refId: string;
  ast: MetricFormulaNode;
  inputs: CalendarInput[];
  parts: Array<CalendarPart & { parentSeconds: number }>;
  gaps: ExactTimeWindow[];
  reads: CalendarRead[];
};

export function mergeMetricWindows(ranges: ExactTimeWindow[]): ExactTimeWindow[] {
  const merged: ExactTimeWindow[] = [];
  for (const range of [...ranges].sort((a, b) => a.from - b.from)) {
    const last = merged.at(-1);
    if (last && range.from <= last.to + 1) last.to = Math.max(last.to, range.to);
    else merged.push({ ...range });
  }
  return merged;
}

export function moveMetricWindow(range: ExactTimeWindow, seconds: number) {
  return { from: range.from + seconds * 1000, to: range.to + seconds * 1000 };
}

export function calendarParts(
  parents: CalendarPart[],
  preceding: number,
  shift: MetricCalendarShift,
  clock: ReturnType<typeof metricCalendarClock>
) {
  const parts: CalendarBinding['parts'] = [];
  const gaps: ExactTimeWindow[] = [];
  for (const parent of parents) {
    const elapsed = parent.seconds + preceding;
    const input = moveMetricWindow(parent.range, -elapsed);
    if (input.from < 0)
      gaps.push(
        moveMetricWindow(
          { from: parent.range.from, to: Math.min(parent.range.to, elapsed * 1000 - 1) },
          -parent.seconds
        )
      );
    if (input.to < 0) continue;
    for (const part of calendarHistoryWindows({ from: Math.max(0, input.from), to: input.to }, shift, clock)) {
      const range = moveMetricWindow(part, elapsed);
      if (part.seconds === null) gaps.push(moveMetricWindow(range, -parent.seconds));
      else parts.push({ range, seconds: elapsed + part.seconds, parentSeconds: parent.seconds });
    }
  }
  return { parts, gaps: mergeMetricWindows(gaps) };
}
