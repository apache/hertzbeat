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
import { i18n } from '@/core/i18n/i18n';
import { getHertzBeatVisualTokens } from '@/shared/theme/hertzbeat-theme';
import { monitorSnapshotOptions } from './dashboard-monitor-options';

const display = { theme: 'default' as const, timeZone: 'Asia/Seoul', units: ['ms'], t: i18n.t };

it.each(['default', 'dark'] as const)('uses the %s gauge accent only when thresholds are absent', theme => {
  const saved = { max: 150 };
  const options = monitorSnapshotOptions('GaugeChart', saved, { ...display, theme });
  expect(options).toMatchObject({
    max: 150,
    thresholds: { defaultColor: getHertzBeatVisualTokens(theme).color.brandAccent, steps: [] }
  });
  expect(saved).not.toHaveProperty('thresholds');
  const custom = { thresholds: { defaultColor: '#008844', steps: [{ value: 30 }] } };
  expect(monitorSnapshotOptions('GaugeChart', custom, { ...display, theme })).toBe(custom);
});
it('formats the observed values and the shared sample time in the dashboard zone', () => {
  expect(monitorSnapshotOptions('Table', { density: 'compact' }, display)).toMatchObject({
    density: 'compact',
    columnSettings: [
      { name: 'timestamp', format: { unit: 'datetime-local', timeZone: 'Asia/Seoul' } },
      { name: 'series' },
      { name: 'hertzbeat_monitor_id' },
      { name: 'value', format: { unit: 'milliseconds' }, align: 'right' }
    ]
  });
  expect(monitorSnapshotOptions('Table', {}, { ...display, units: ['%', '%'] })).toMatchObject({
    columnSettings: [
      { name: 'timestamp' },
      { name: 'series #1' },
      { name: 'hertzbeat_monitor_id #1' },
      { name: 'value #1', format: { unit: 'percent' } },
      { name: 'series #2' },
      { name: 'hertzbeat_monitor_id #2' },
      { name: 'value #2' }
    ]
  });
});
it('respects configured, hidden and transformed columns', () => {
  for (const saved of [
    { columnSettings: [{ name: 'value', format: { unit: 'seconds' } }] },
    { defaultColumnHidden: true },
    { transforms: [{ kind: 'merge' }] }
  ]) {
    expect(monitorSnapshotOptions('Table', saved, display)).toBe(saved);
  }
});
