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

import type { TFunction } from 'i18next';
import type { RuntimeTheme } from '@/core/runtime-preferences';
import { getHertzBeatVisualTokens } from '@/shared/theme/hertzbeat-theme';
import { sourceFormat } from '../metrics/metric-display-unit';

export type MonitorSnapshot = {
  timeZone: string;
  units: (string | undefined)[];
};
type Display = MonitorSnapshot & { t: TFunction; theme: RuntimeTheme };

export function monitorSnapshotOptions(kind: string, options: Record<string, unknown>, display: Display) {
  if (kind === 'GaugeChart' && options.thresholds === undefined) {
    const defaultColor = getHertzBeatVisualTokens(display.theme).color.brandAccent;
    return { ...options, thresholds: { defaultColor, steps: [] } };
  }
  // Saved columns and transformations own the resulting names, visibility and formatting.
  if (kind !== 'Table' || options.columnSettings || options.defaultColumnHidden || options.transforms) return options;
  const { t, timeZone, units } = display;
  const columns = units.flatMap((unit, index) => {
    // Perses adds a query index to each value and label, but keeps one shared timestamp.
    const suffix = units.length === 1 ? '' : ' #' + String(index + 1);
    const format = sourceFormat(unit);
    const extra = !format && unit ? ' · ' + unit : '';
    return [
      { name: 'series' + suffix, header: t('exploreMetric.series') + suffix, width: 'auto' },
      { name: 'hertzbeat_monitor_id' + suffix, header: t('monitor.metadata.id') + suffix, width: 98 },
      {
        name: 'value' + suffix,
        header: t('exploreMetric.value') + suffix + extra,
        align: 'right',
        width: 96,
        format: { unit: format ?? 'decimal' }
      }
    ];
  });
  return {
    ...options,
    columnSettings: [
      {
        name: 'timestamp',
        header: t('explore.time') + ' · ' + timeZone,
        width: 180,
        format: { unit: 'datetime-local', timeZone }
      },
      ...columns
    ]
  };
}
