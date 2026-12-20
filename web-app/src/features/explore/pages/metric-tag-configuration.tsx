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

import { Button, Select } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ExactTimeWindow } from '@/shared/query-context';
import { useMetricInventory } from '../controller/use-metric-inventory';
import { useMetricTagInventory } from '../controller/use-metric-tag-policy';
import type { MetricExploreQuery } from '../model/explore-query';
import { eligible } from '../model/metric-tag-policy';
import { MetricTagPolicyEditor } from './metric-tag-policy-editor';
import styles from '../components/metric-inventory-table.module.css';

type Props = { initial: string[]; window: ExactTimeWindow; query: MetricExploreQuery; close: () => void };

export function MetricTagConfiguration({ initial, window, query, close }: Props) {
  const { t } = useTranslation();
  const [names, setNames] = useState(initial);
  const [saved, setSaved] = useState(false);
  const { basis, workspace } = useMetricTagInventory(names, window);
  return (
    <section aria-label={t('explore.tagPolicy.title')}>
      <div className={styles.controls}>
        <h3>{t('explore.tagPolicy.title')}</h3>
        <Button onClick={close}>{t('common.back')}</Button>
      </div>
      <p>{t('explore.tagPolicy.scope', { workspace })}</p>
      <p>
        <time dateTime={new Date(window.from).toISOString()}>{new Date(window.from).toISOString()}</time>
        {' – '}
        <time dateTime={new Date(window.to).toISOString()}>{new Date(window.to).toISOString()}</time>
      </p>
      <TagMetrics
        query={query}
        window={window}
        names={names}
        change={value => {
          setNames(value);
          setSaved(false);
        }}
      />
      {saved && <p role="status">{t('explore.tagPolicy.saved')}</p>}
      {basis.isError && (
        <p role="alert">
          {t('explore.tagPolicy.failed')}{' '}
          <Button
            onClick={() => {
              void basis.refetch();
            }}
          >
            {t('common.retry')}
          </Button>
        </p>
      )}
      {names.length > 0 && basis.isFetching && <p role="status">{t('common.loading')}</p>}
      {names.length > 0 && basis.data && !basis.isFetching && !basis.isError && (
        <MetricTagPolicyEditor key={basis.data.receipt} base={basis.data} window={window} setSaved={setSaved} />
      )}
    </section>
  );
}

function TagMetrics({
  query,
  window,
  names,
  change
}: Pick<Props, 'query' | 'window'> & { names: string[]; change: (names: string[]) => void }) {
  const { t } = useTranslation();
  const metrics = useMetricInventory({ ...query, start: window.from, end: window.to, windowMode: undefined });
  const options = (metrics.data?.items ?? []).filter(eligible).map(item => ({ value: item.metricName }));
  return (
    <>
      <label>
        {t('explore.tagPolicy.selection')}
        <Select
          mode="multiple"
          className={styles.tagMetrics!}
          aria-label={t('explore.tagPolicy.selection')}
          value={names}
          maxCount={10}
          showSearch
          filterOption={false}
          onSearch={metrics.setSearch}
          options={options}
          loading={metrics.state === 'loading'}
          getPopupContainer={(node: HTMLElement) => node.parentElement ?? node}
          onChange={change}
        />
      </label>
      {(metrics.state === 'error' || metrics.state === 'permission') && (
        <p role="alert">
          {t('explore.tagPolicy.failed')}
          <Button onClick={metrics.retry}>{t('common.retry')}</Button>
        </p>
      )}
    </>
  );
}
