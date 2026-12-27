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
import { formatShortLocalTimeRange } from './format-local-time';

describe('short local evidence window', () => {
  it('shows the two exact second boundaries with one shared timezone', () => {
    const result = formatShortLocalTimeRange(Date.parse('2026-09-05T09:35:00Z'), Date.parse('2026-09-05T10:05:00Z'), {
      locale: 'en-US',
      timeZone: 'UTC'
    });
    expect(result).toContain('09:35:00');
    expect(result).toContain('10:05:00');
    expect(result.split('UTC')).toHaveLength(2);
  });

  it('retains both millisecond boundaries of a short span window', () => {
    const start = Date.parse('2026-11-29T06:07:50.990Z');
    const label = formatShortLocalTimeRange(start, start + 30, { locale: 'en-US', timeZone: 'UTC' });
    expect(label).toContain('06:07:50.990');
    expect(label).toContain('06:07:51.020');
    expect(label.split('UTC')).toHaveLength(2);
  });

  it('keeps a dated exact window precise even over an hour', () => {
    const start = Date.parse('2026-11-29T06:07:50.025Z');
    const label = formatShortLocalTimeRange(start, start + 3600000, { date: true, locale: 'en-US', timeZone: 'UTC' });
    expect(label).toContain('2026');
    expect(label).toContain('06:07:50.025');
    expect(label).toContain('07:07:50.025');
  });

  it('includes calendar dates when the local range crosses midnight', () => {
    const result = formatShortLocalTimeRange(Date.parse('2026-09-05T23:35:00Z'), Date.parse('2026-09-06T00:05:00Z'), {
      locale: 'en-US',
      timeZone: 'UTC'
    });
    expect(result).toContain('09/05');
    expect(result).toContain('09/06');
    expect(result).toContain('23:35:00');
    expect(result).toContain('00:05:00');
  });

  it.each(['en-US', 'zh-CN'])('includes both years across a local year boundary in %s', locale => {
    const result = formatShortLocalTimeRange(Date.parse('2026-12-31T15:35:00Z'), Date.parse('2026-12-31T16:05:00Z'), {
      locale,
      timeZone: 'Asia/Shanghai'
    });
    expect(result).toContain('2026');
    expect(result).toContain('2027');
    expect(result).toContain('23:35:00');
    expect(result).toContain('00:05:00');
  });

  it('keeps same-year dates compact even when the UTC years differ', () => {
    const result = formatShortLocalTimeRange(Date.parse('2026-12-31T23:35:00Z'), Date.parse('2027-01-01T00:05:00Z'), {
      locale: 'en-US',
      timeZone: 'Asia/Shanghai'
    });
    expect(result).not.toContain('2026');
    expect(result).not.toContain('2027');
    expect(result).toContain('07:35:00');
    expect(result).toContain('08:05:00');
  });

  it('retains both timezone offsets for an ambiguous daylight-saving overlap', () => {
    const result = formatShortLocalTimeRange(Date.parse('2026-11-01T05:30:00Z'), Date.parse('2026-11-01T06:30:00Z'), {
      locale: 'en-US',
      timeZone: 'America/New_York'
    });
    expect(result).toContain('EDT');
    expect(result).toContain('EST');
  });

  it.each([
    ['2026-03-08T09:30:00Z', '2026-03-08T10:30:00Z', '01:30:00', '03:30:00', 'PST', 'PDT'],
    ['2026-11-01T08:30:00Z', '2026-11-01T09:30:00Z', '01:30:00', '01:30:00', 'PDT', 'PST']
  ])(
    'labels both LA offsets across DST at %s without changing the absolute window',
    (start, end, fromTime, toTime, fromZone, toZone) => {
      const window = { from: Date.parse(start), to: Date.parse(end) };
      const original = { ...window };
      const result = formatShortLocalTimeRange(window.from, window.to, {
        locale: 'en-US',
        timeZone: 'America/Los_Angeles'
      });
      expect(result).toContain(fromTime + ' ' + fromZone);
      expect(result).toContain(toTime + ' ' + toZone);
      expect(window).toEqual(original);
      expect(window.to - window.from).toBe(3_600_000);
    }
  );
});
