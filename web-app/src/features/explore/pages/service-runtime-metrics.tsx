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

import { Button, Select } from 'antd';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { HertzBeatMetricTimeSeriesResult, HertzBeatTimeZoneProvider } from '@/platform/perses';
import type { ServicesQuery } from '@/shared/navigation/services-path';
import { investigationPrimitiveMessages } from '../components/explore-investigation-messages';
import {
  runtimeMetricPermissionDenied,
  useRuntimeMetricInventory,
  useRuntimeMetricSeries
} from '../controller/use-runtime-metric-series';
import type { MetricInventory } from '../model/explore-metric-inventory';
import { buildExplorePath } from '../model/explore-url-model';
import {
  buildRuntimeSeriesQuery,
  isRuntimeHistogram,
  runtimeMetricChoices,
  type RuntimeMetricScope
} from '../model/service-runtime-metric-query';
import styles from './service-runtime-metrics.module.css';

type Props = {
  query: RuntimeMetricScope;
  source: ServicesQuery;
  selected: string | undefined;
  select: (name: string) => void;
  revision: number;
};

export function ServiceRuntimeMetrics({ query, source, selected, select, revision }: Props) {
  const { t } = useTranslation();
  const inventory = useRuntimeMetricInventory(query, revision);
  if (inventory.isPending) return <p role="status">{t('services.state.loading')}</p>;
  if (inventory.isError) return <RuntimeFailure error={inventory.error} retry={() => void inventory.refetch()} />;
  const items = runtimeMetricChoices(inventory.data.items);
  const metric = selectedRuntimeMetric(items, selected);
  if (!metric) return <p role="status">{t('services.runtime.empty')}</p>;

  const seriesQuery = buildRuntimeSeriesQuery(query, source, metric);
  const label = runtimeMetricLabel(metric);
  return (
    <>
      <div className={styles.controls}>
        <Select<string>
          aria-label={t('services.runtime.metric')}
          className={styles.select ?? ''}
          value={metric.metricName}
          options={items.map(item => ({ value: item.metricName, label: runtimeMetricLabel(item) }))}
          optionRender={option => <span className={styles.option}>{option.label}</span>}
          onChange={select}
          showSearch
          optionFilterProp="label"
          virtual={false}
        />
        <Link to={buildExplorePath(seriesQuery)}>{t('entity.signals.openExplore')}</Link>
      </div>
      {inventory.data.truncated && (
        <p role="status">{t('services.runtime.truncated', { count: inventory.data.limit })}</p>
      )}
      <RuntimeChart query={seriesQuery} label={label} revision={revision} />
    </>
  );
}

function selectedRuntimeMetric(items: MetricInventory['items'], name: string | undefined) {
  return (
    items.find(item => item.metricName === name) ??
    items.find(item => item.metricName.endsWith('_memory_used_bytes')) ??
    items[0]
  );
}

function runtimeMetricLabel(item: MetricInventory['items'][number]) {
  return item.metricName + (isRuntimeHistogram(item) ? ' · P95' : '');
}

function RuntimeChart({ query, label, revision }: { query: RuntimeMetricScope; label: string; revision: number }) {
  const { t } = useTranslation();
  const series = useRuntimeMetricSeries(query, revision);
  if (series.isPending) return <p role="status">{t('services.state.loading')}</p>;
  if (series.isError) return <RuntimeFailure error={series.error} retry={() => void series.refetch()} />;
  if (!series.data) return <p role="status">{t('explore.empty.metrics')}</p>;
  return (
    <HertzBeatTimeZoneProvider timeZone={query.timeZone ?? 'UTC'}>
      <HertzBeatMetricTimeSeriesResult
        {...series.data}
        className={styles.plot}
        title={label}
        ariaLabel={label}
        messages={investigationPrimitiveMessages(t)}
        timeSeriesLegend
        variant="compact"
      />
    </HertzBeatTimeZoneProvider>
  );
}

function RuntimeFailure({ error, retry }: { error: unknown; retry: () => void }) {
  const { t } = useTranslation();
  const permission = runtimeMetricPermissionDenied(error);
  return (
    <p role="status">
      {t(permission ? 'services.state.permission' : 'services.state.error')}
      {!permission && (
        <Button type="link" onClick={retry}>
          {t('common.retry')}
        </Button>
      )}
    </p>
  );
}
