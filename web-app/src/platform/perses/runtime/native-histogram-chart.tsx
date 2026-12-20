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

import { lazy, Suspense, useState, type ReactNode } from 'react';
import { Segmented, Select } from 'antd';
import { useTranslation } from 'react-i18next';
import type { HistogramSamples } from '../metrics/native-histogram';
import type { MetricView } from '../metrics/metric-view';
import styles from './native-histogram-chart.module.css';

const Plot = lazy(() => import('./native-histogram-plot'));
type Mode = MetricView['distribution'];
type Series = {
  key: string;
  name: string;
  labels: Record<string, string>;
  histograms?: HistogramSamples | undefined;
  histogramUnit?: string | undefined;
};

type Props = {
  series: Series[];
  mode?: Mode;
  onChange?: ((mode: Mode) => void) | undefined;
  children: ReactNode;
};

export function NativeHistogramChart({ series, mode, onChange, children }: Props) {
  if (!series.length || !series.every(item => item.histograms !== undefined)) return <>{children}</>;
  const sampled = series.filter(item => item.histograms?.length);
  return <BucketView key={onChange ? undefined : mode} {...{ mode, onChange, children }} series={sampled} />;
}

function BucketView({ series, mode, onChange, children }: Props) {
  const { t } = useTranslation();
  const [localMode, setMode] = useState(mode);
  const [selection, select] = useState('');
  const current = series.find(item => item.key === selection) ?? series[0];
  const display = (onChange ? mode : localMode) ?? 'trend';
  if (!current?.histograms) return <p role="status">{t('explore.metricComposition.noOutputs')}</p>;
  return (
    <div className={styles.view}>
      <div className={styles.controls}>
        <Segmented<typeof display>
          aria-label={t('exploreMetric.distribution')}
          value={display}
          options={(['trend', 'histogram', 'heatmap'] as const).map(value => ({
            value,
            label: t('exploreMetric.' + value)
          }))}
          onChange={value => (onChange ?? setMode)(value === 'trend' ? undefined : value)}
        />
        {display !== 'trend' && series.length > 1 && (
          <Select
            className={styles.series ?? ''}
            aria-label={t('exploreMetric.series')}
            value={current.key}
            onChange={select}
            options={series.map(seriesOption)}
          />
        )}
      </div>
      {display === 'trend' ? (
        children
      ) : (
        <section
          aria-label={t('exploreMetric.distribution')}
          data-distribution={display}
          className={styles.distribution}
        >
          <Suspense fallback={<p role="status">{t('common.loading')}</p>}>
            <Plot samples={current.histograms} unit={current.histogramUnit} mode={display} />
          </Suspense>
        </section>
      )}
    </div>
  );
}

function seriesOption({ key, name, labels }: Series) {
  const tags = Object.entries(labels)
    .filter(([key]) => key !== '__name__')
    .map(([key, value]) => key + '=' + value);
  return { value: key, label: [name, ...tags].join(' · ') };
}
