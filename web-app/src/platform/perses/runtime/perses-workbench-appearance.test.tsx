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

import { rgbToHex, useTheme, type Theme } from '@mui/material/styles';
import { useChartsTheme } from '@perses-dev/components';
import type { PanelDefinition } from '@perses-dev/spec';
import { getSeriesColor } from '@perses-dev/timeseries-chart-plugin/lib/utils/palette-gen.js';
import { getTimeSeries } from '@perses-dev/timeseries-chart-plugin/lib/utils/data-transform.js';
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useEffect, type ComponentProps, type ReactNode } from 'react';

const context = vi.hoisted(() => ({ mode: 'default' }));
vi.mock('@/core/runtime-theme-context', () => ({ useRuntimeTheme: () => ({ theme: context.mode }) }));
vi.mock('@perses-dev/dashboards', async original => ({
  ...(await original<typeof import('@perses-dev/dashboards')>()),
  Panel: PanelReceipt
}));
vi.mock('@perses-dev/plugin-system', async original => ({
  ...(await original<typeof import('@perses-dev/plugin-system')>()),
  DataQueriesProvider: ({ children }: { children: ReactNode }) => children
}));

import { HertzBeatMetricTimeSeriesResult } from './hertzbeat-perses-primitives';
import PersesDashboardSnapshot from './perses-dashboard-snapshot';
import { createHertzBeatChartsTheme } from './hertzbeat-perses-charts-theme';
import { createHertzBeatPersesTheme } from './hertzbeat-perses-theme';

let receipt:
  | {
      definition: PanelDefinition;
      mui: Theme;
      charts: ReturnType<typeof useChartsTheme>;
    }
  | undefined;

function PanelReceipt({ definition }: { definition: PanelDefinition }) {
  const mui = useTheme();
  const charts = useChartsTheme();
  useEffect(() => {
    receipt = { definition, mui, charts };
  }, [definition, mui, charts]);
  return <div data-testid="native-panel-receipt" />;
}

const timeWindow = { from: 1_750_000_000_000, to: 1_750_000_060_000 };
const props: ComponentProps<typeof HertzBeatMetricTimeSeriesResult> = {
  title: 'Metric',
  ariaLabel: 'Actual metric',
  query: { signal: 'metrics', queryKind: 'time-series', timeWindow, metric: { name: 'actual_metric' } },
  outcome: {
    state: 'ready',
    truncated: false,
    data: {
      timeWindow,
      source: null,
      series: [
        {
          key: 'actual_metric',
          name: 'actual_metric',
          labels: {},
          points: [
            { timestamp: timeWindow.from, value: 4 },
            { timestamp: timeWindow.to, value: 8 }
          ]
        }
      ]
    }
  },
  messages: {
    loading: 'Loading',
    empty: 'Empty',
    truncated: 'Truncated',
    truncationUnknown: 'Unknown completeness',
    runtimeError: 'Unavailable',
    failures: {
      'perses.query.invalid': 'Invalid',
      'perses.query.permission': 'Permission',
      'perses.query.overloaded': 'Overloaded',
      'perses.query.unavailable': 'Unavailable',
      'perses.query.contract': 'Contract'
    }
  }
};

afterEach(() => {
  cleanup();
  receipt = undefined;
});

it.each(['default', 'dark'] as const)(
  'forwards opt-in %s workbench appearance through the public primitive without changing defaults',
  async mode => {
    context.mode = mode;
    const view = render(<HertzBeatMetricTimeSeriesResult {...props} timeSeriesAppearance="workbench" />);
    await vi.dynamicImportSettled();
    await waitFor(() => expect(receipt).toBeDefined());
    const active = receipt!;
    const theme = active.charts.echartsTheme;
    for (const axis of ['timeAxis', 'valueAxis', 'categoryAxis'])
      expect(theme[axis]).toMatchObject({ axisLabel: { fontSize: 10 } });
    expect(theme.legend).toMatchObject({ textStyle: { fontSize: 12 } });
    expect(active.mui.typography.body2.fontSize).toBe('0.75rem');
    const visual = active.definition.spec.plugin.spec.visual as Parameters<typeof getTimeSeries>[3];
    expect(visual).toMatchObject({ display: 'line', lineWidth: 2, palette: { mode: 'categorical' } });
    const colors = theme.color as string[];
    expect(colors[0]).toBe(active.mui.palette.primary.main);
    for (const color of colors) expect(contrast(color, active.mui.palette.background.paper)).toBeGreaterThanOrEqual(3);
    const color = getSeriesColor({
      categoricalPalette: colors,
      visual,
      muiPrimaryColor: active.mui.palette.primary.main,
      seriesName: 'actual_metric',
      seriesIndex: 0,
      queryHasMultipleResults: false
    });
    expect(color).toBe(active.mui.palette.primary.main);
    const line = getTimeSeries(
      'actual_metric',
      0,
      'actual_metric',
      visual,
      { rangeMs: 60_000 } as Parameters<typeof getTimeSeries>[4],
      color
    );
    expect(line).toMatchObject({ lineStyle: { width: 2 }, color });

    view.rerender(
      <HertzBeatMetricTimeSeriesResult
        {...props}
        timeSeriesAppearance="workbench"
        timeSeriesStyle={{ lineStyle: 'dashed', lineWidth: 3 }}
      />
    );
    await waitFor(() =>
      expect(receipt!.definition.spec.plugin.spec.visual).toMatchObject({ lineStyle: 'dashed', lineWidth: 3 })
    );
    const changed = receipt!.definition.spec.plugin.spec.visual as typeof visual;
    expect(
      getTimeSeries(
        'actual_metric',
        0,
        'actual_metric',
        changed,
        { rangeMs: 60_000 } as Parameters<typeof getTimeSeries>[4],
        color
      )
    ).toMatchObject({ lineStyle: { type: 'dashed', width: 3 } });
    view.rerender(<HertzBeatMetricTimeSeriesResult {...props} />);
    await waitFor(() => expect(receipt!.charts.echartsTheme.timeAxis).toMatchObject({ axisLabel: { fontSize: 11 } }));
    const regular = createHertzBeatChartsTheme(createHertzBeatPersesTheme(mode, true)).echartsTheme;
    expect(receipt!.charts.echartsTheme).toEqual(regular);
    expect(receipt!.mui.typography.body2.fontSize).toBe('12px');
    expect(receipt!.definition.spec.plugin.spec.visual).toMatchObject({ lineWidth: 1.75 });
    if (mode === 'default') expect(receipt!.definition.spec.plugin.spec.visual).not.toHaveProperty('palette');

    view.rerender(
      <PersesDashboardSnapshot
        definition={{
          kind: 'Panel',
          spec: { display: { name: 'Readings' }, queries: [], plugin: { kind: 'Table', spec: { density: 'compact' } } }
        }}
        timeWindow={timeWindow}
        samples={[]}
      />
    );
    await waitFor(() => expect(receipt!.definition.spec.plugin.kind).toBe('Table'));
    expect(receipt!.mui.typography.body2.lineHeight).toBe('18px');
  }
);

function contrast(first: string, second: string) {
  const luminance = (css: string) => {
    const hex = rgbToHex(css);
    return [1, 3, 5].reduce((sum, offset, index) => {
      const channel = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
      const linear = channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      return sum + linear * [0.2126, 0.7152, 0.0722][index]!;
    }, 0);
  };
  const left = luminance(first);
  const right = luminance(second);
  return (Math.max(left, right) + 0.05) / (Math.min(left, right) + 0.05);
}
