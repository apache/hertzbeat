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

export function formatShortLocalTime(
  timestamp: number,
  options: { milliseconds?: boolean; date?: boolean; year?: boolean; timeZone?: string | undefined } = {}
) {
  return new Intl.DateTimeFormat(undefined, {
    ...(options.year ? ({ year: 'numeric' } as const) : {}),
    ...(options.date ? ({ month: '2-digit', day: '2-digit' } as const) : {}),
    timeZone: options.timeZone,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
    timeZoneName: 'short',
    ...(options.milliseconds ? ({ fractionalSecondDigits: 3 } as const) : {})
  }).format(new Date(timestamp));
}

export function formatShortLocalTimeRange(
  from: number,
  to: number,
  options: { locale?: string; timeZone?: string | undefined; date?: boolean } = {}
) {
  const calendar = new Intl.DateTimeFormat(options.locale, { dateStyle: 'short', timeZone: options.timeZone });
  const crossesDate = calendar.format(from) !== calendar.format(to);
  const year = new Intl.DateTimeFormat(options.locale, { year: 'numeric', timeZone: options.timeZone });
  const crossesYear = year.format(from) !== year.format(to);
  const timeOptions: Intl.DateTimeFormatOptions = {
    ...(options.date || crossesYear ? ({ year: 'numeric' } as const) : {}),
    ...rangePrecision(from, to, options.date ?? false),
    ...(options.date || crossesDate ? ({ month: '2-digit', day: '2-digit' } as const) : {}),
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
    timeZone: options.timeZone
  };
  const zoneFormatter = new Intl.DateTimeFormat(options.locale, { ...timeOptions, timeZoneName: 'short' });
  const fromZone = zoneFormatter.formatToParts(from).find(part => part.type === 'timeZoneName')?.value;
  const toZone = zoneFormatter.formatToParts(to).find(part => part.type === 'timeZoneName')?.value;
  if (fromZone !== toZone) return `${zoneFormatter.format(from)} – ${zoneFormatter.format(to)}`;
  const range = new Intl.DateTimeFormat(options.locale, timeOptions).formatRange(new Date(from), new Date(to));
  return toZone ? `${range} ${toZone}` : range;
}

export function formatZonedTimeRange(
  from: number,
  to: number,
  options: { timeZone: string; locale?: string; date?: boolean }
) {
  const label = formatShortLocalTimeRange(from, to, options);
  return label.endsWith(' ' + options.timeZone) ? label : label + ' · ' + options.timeZone;
}

function rangePrecision(from: number, to: number, fullDate: boolean): Intl.DateTimeFormatOptions {
  if (!fullDate && to - from >= 1000) return {};
  return from % 1000 || to % 1000 ? { fractionalSecondDigits: 3 } : {};
}
