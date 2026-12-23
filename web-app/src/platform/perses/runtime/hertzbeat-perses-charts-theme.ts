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

import { alpha, darken, getContrastRatio, lighten, type Theme } from '@mui/material/styles';
import {
  amber,
  blue,
  blueGrey,
  brown,
  cyan,
  deepOrange,
  deepPurple,
  green,
  indigo,
  lightBlue,
  lightGreen,
  lime,
  orange,
  pink,
  purple,
  teal
} from '@mui/material/colors';
import { getConsistentCategoricalColor } from '@perses-dev/timeseries-chart-plugin/lib/utils/palette.js';
import type { TimeSeriesData } from '@perses-dev/spec';
import { generateChartsTheme } from '@perses-dev/components';
import visualTokens from '@/shared/theme/visual-tokens.json';

const workbenchTimeLabels = {
  margin: 6,
  // ECharts includes padding in its overlap check when the label has a background.
  backgroundColor: 'transparent',
  padding: [0, 3],
  showMinLabel: true,
  showMaxLabel: true,
  alignMinLabel: 'left',
  alignMaxLabel: 'right'
} as const;

export function createHertzBeatChartsTheme(
  theme: Theme,
  compact = false,
  reducedMotion = false,
  countAxisMax?: number,
  appearance?: 'workbench',
  consistentSeries?: TimeSeriesData['series'],
  fontFamily = canvasFontFamily(theme)
) {
  const workbench = appearance === 'workbench';
  const fontSize = workbench ? visualTokens.length['font-size-secondary'] : 11;
  const axis = chartAxis(theme, workbench);
  const generated = generateChartsTheme(theme, {
    echartsTheme: {
      textStyle: { fontSize, fontFamily },
      categoryAxis: axis,
      timeAxis: {
        ...axis,
        ...(workbench && {
          splitNumber: 5,
          axisLabel: { ...axis.axisLabel, ...workbenchTimeLabels },
          splitLine: { ...axis.splitLine, show: false }
        }),
        ...(compact && countAxisMax !== undefined
          ? {
              axisLabel: { ...axis.axisLabel, alignMinLabel: 'left', alignMaxLabel: 'right' },
              splitLine: { ...axis.splitLine, show: false }
            }
          : {})
      },
      valueAxis: {
        ...axis,
        axisLine: { show: false },
        ...(workbench && { axisLabel: { ...axis.axisLabel, margin: 5 } }),
        ...(compact && compactValueAxis(axis.axisLabel, countAxisMax))
      },
      legend: { backgroundColor: 'transparent', textStyle: { color: theme.palette.text.secondary, fontSize } },
      line: { connectNulls: false, smooth: false },
      bar: { barWidth: '50%', barMaxWidth: 25 },
      ...(reducedMotion ? { animation: false } : {})
    }
  });
  // Overview counts are neutral; brand color remains reserved for active controls.
  // Assign after merging because the native merger retains palette array tails.
  applyChartPalette(generated, theme, compact, countAxisMax, appearance);
  if (consistentSeries) generated.echartsTheme.color = consistentColors(theme, consistentSeries);
  return generated;
}

// Canvas rejects the entire font shorthand, including the size, if a CSS variable is unresolved.
export function canvasFontFamily(theme: Theme) {
  const root = globalThis.document?.documentElement;
  const stack = root && getComputedStyle(root).getPropertyValue('--hb-font-family-sans').trim();
  return (
    stack ||
    (theme.typography.fontFamily ?? 'system-ui, sans-serif').replace('var(--hb-font-cjk, system-ui)', 'system-ui')
  );
}

function chartAxis(theme: Theme, workbench: boolean) {
  const dark = theme.palette.mode === 'dark';
  const fontSize = workbench ? 10 : 11;
  return {
    axisLabel: { color: theme.palette.text.secondary, fontSize, hideOverlap: true },
    axisTick: { show: false },
    axisLine: { lineStyle: { color: alpha(theme.palette.text.primary, dark ? 0.24 : 0.14) } },
    splitLine: { lineStyle: { color: alpha(theme.palette.text.primary, dark ? 0.12 : 0.07), width: 1, opacity: 1 } }
  };
}

function compactValueAxis(label: { color: string; fontSize: number; hideOverlap: boolean }, countMax?: number) {
  const show = countMax !== undefined;
  return {
    ...(show && { splitNumber: 1, minInterval: 1, interval: Math.max(1, Math.ceil(countMax)) }),
    axisLabel: { ...label, show, showMinLabel: show, showMaxLabel: show }
  };
}

function applyChartPalette(
  generated: ReturnType<typeof generateChartsTheme>,
  theme: Theme,
  compact: boolean,
  countAxisMax?: number,
  appearance?: 'workbench'
) {
  if (compact) {
    generated.echartsTheme.color = [histogramColor(theme, countAxisMax)];
    return;
  }
  if (appearance !== 'workbench') return;
  const paper = theme.palette.background.paper;
  const swatches = new Set<string>([theme.palette.primary.main]);
  const nativeColors = generated.echartsTheme.color as string[];
  const adjust = theme.palette.mode === 'dark' ? lighten : darken;
  for (const color of nativeColors) {
    if (getContrastRatio(color, paper) >= 3) swatches.add(color);
  }
  // Keep the existing palette order. Reuse the native low-contrast hues for additional series.
  for (const color of nativeColors) {
    if (swatches.has(color)) continue;
    for (const amount of [0.2, 0.4, 0.6, 0.8]) {
      const adjusted = adjust(color, amount);
      if (getContrastRatio(adjusted, paper) >= 3) {
        swatches.add(adjusted);
        break;
      }
    }
  }
  generated.echartsTheme.color = [...swatches];
}

function histogramColor(theme: Theme, countAxisMax?: number) {
  return countAxisMax === undefined ? theme.palette.primary.main : theme.palette.text.secondary;
}

// Use the tag group as Perses' palette key so aliases, sorting, and single-group split panels agree.
function consistentColors(theme: Theme, series: TimeSeriesData['series']) {
  const shades = [
    blue,
    orange,
    teal,
    pink,
    purple,
    green,
    amber,
    indigo,
    brown,
    cyan,
    deepOrange,
    lightGreen,
    deepPurple,
    blueGrey,
    lightBlue,
    lime
  ];
  const colors = shades.map(shade => {
    if (theme.palette.mode === 'dark') return shade[300];
    return (
      [shade[700], shade[900]].find(color => getContrastRatio(color, theme.palette.background.paper) >= 3) ??
      darken(shade[900], 0.25)
    );
  });
  return series.map(item => {
    const labels = item.labels ?? {};
    const tags = Object.keys(labels)
      .filter(key => key !== '__name__')
      .sort()
      .map(key => [key, labels[key]]);
    const identity = tags.length ? JSON.stringify(tags) : (labels.__name__ ?? item.name);
    return getConsistentCategoricalColor(identity, false, colors, colors);
  });
}
