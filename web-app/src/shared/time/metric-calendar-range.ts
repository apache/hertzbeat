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

export const metricDayMs = 86_400_000;
/** Calendar windows may span a leap year. */
export const calendarRangeMs = 366 * metricDayMs;

/** Preserve the actual point budget for fixed rollups, even when it ends part way through a day. */
export function formatMetricWindowLimit(maximum: number, locale: string) {
  let remaining = maximum;
  const parts: string[] = [];
  for (const [unit, width] of [
    ['day', metricDayMs],
    ['hour', 3_600_000],
    ['minute', 60_000],
    ['second', 1_000]
  ] as const) {
    const value = Math.floor(remaining / width);
    if (value > 0)
      parts.push(new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay: 'short' }).format(value));
    remaining %= width;
  }
  return parts.join(' ');
}
