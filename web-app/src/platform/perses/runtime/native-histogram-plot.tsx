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

import { EChart, useTimeZone } from '@perses-dev/components';
import { theme } from 'antd';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { bucketLabel, type HistogramSamples } from '../metrics/native-histogram';

export default function NativeHistogramPlot({
  samples,
  unit,
  mode
}: {
  samples: HistogramSamples;
  unit?: string | undefined;
  mode: 'histogram' | 'heatmap';
}) {
  const { t } = useTranslation();
  const { formatWithUserTimeZone } = useTimeZone();
  const { colorTextSecondary, colorPrimary, colorFillSecondary } = theme.useToken().token;
  const sorted = useMemo(() => [...samples].sort((a, b) => a.timestamp - b.timestamp), [samples]);
  const last = sorted[sorted.length - 1]!;
  const option = useMemo(() => {
    const shared = {
      animation: false,
      grid: { top: 12, left: 8, right: 14, bottom: 6, containLabel: true },
      textStyle: { color: colorTextSecondary },
      color: [colorPrimary],
      tooltip: { trigger: 'item', confine: true, renderMode: 'richText' }
    };
    if (mode === 'histogram')
      return {
        ...shared,
        xAxis: { type: 'category', data: last.histogram.buckets.map(bucketLabel) },
        yAxis: { type: 'value' },
        series: [{ type: 'bar', data: last.histogram.buckets.map(bucket => bucket.count) }]
      };
    const { labels, cells } = heatmapCells(sorted);
    return {
      ...shared,
      xAxis: {
        type: 'category',
        data: sorted.map(p => formatWithUserTimeZone(new Date(p.timestamp), 'MM-dd HH:mm:ss.SSS')),
        axisLabel: { hideOverlap: true }
      },
      yAxis: { type: 'category', data: labels },
      visualMap: {
        show: false,
        min: 0,
        max: cells.reduce((max, p) => Math.max(max, p[2]!), 1),
        inRange: { color: [colorFillSecondary, colorPrimary] }
      },
      series: [{ type: 'heatmap', data: cells }]
    };
  }, [mode, sorted, last, formatWithUserTimeZone, colorTextSecondary, colorPrimary, colorFillSecondary]);
  return (
    <>
      <div>
        {t('exploreMetric.observations', { count: last.histogram.count })}
        {unit && <> · {unit}</>} ·{' '}
        <time dateTime={new Date(last.timestamp).toISOString()}>
          {formatWithUserTimeZone(new Date(last.timestamp), 'yyyy-MM-dd HH:mm:ss.SSS')}
        </time>
      </div>
      <EChart option={option} style={{ flex: '1 0 190px', minHeight: 190, width: '100%' }} />
    </>
  );
}

function heatmapCells(sorted: HistogramSamples) {
  const buckets = new Map(sorted.flatMap(({ histogram }) => histogram.buckets.map(b => [bucketLabel(b), b] as const)));
  const labels = [...buckets.keys()].sort(
    (a, b) =>
      parseFloat(buckets.get(a)!.lower.replace('Inf', 'Infinity')) -
      parseFloat(buckets.get(b)!.lower.replace('Inf', 'Infinity'))
  );
  const indices = new Map(labels.map((label, i) => [label, i]));
  const cells = sorted.flatMap(({ histogram }, x) =>
    histogram.buckets.map(b => [x, indices.get(bucketLabel(b))!, b.count])
  );
  return { labels, cells };
}
