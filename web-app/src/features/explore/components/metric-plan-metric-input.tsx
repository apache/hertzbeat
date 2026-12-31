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

import { CloseOutlined } from '@ant-design/icons';
import { useRef } from 'react';
import { AutoComplete, Button, Input, type GetRef } from 'antd';
import styles from './metric-query-row-layout.module.css';
import { useTranslation } from 'react-i18next';
import type { MetricQueryRow } from '@/platform/perses';

export function MetricPlanMetricInput({ row, onChange }: { row: MetricQueryRow; onChange: (metric: string) => void }) {
  const { t } = useTranslation();
  return (
    <Input
      aria-label={t('explore.metricComposition.metric', { ref: row.refId })}
      placeholder={t('explore.metricComposition.metricPlaceholder')}
      maxLength={256}
      title={row.metric}
      data-metric-plan-ref={row.refId}
      value={row.metric}
      onChange={event => onChange(event.target.value)}
    />
  );
}

export function MetricPlanGroupInput({
  row,
  keys,
  onChange
}: { row: MetricQueryRow; onChange: (groupBy: string) => void } & { keys: readonly string[] | undefined }) {
  const { t } = useTranslation();
  const input = useRef<GetRef<typeof AutoComplete>>(null);
  const clear = t('explore.metricComposition.clearGrouping', { field: row.groupBy });
  return (
    <div className={styles.groupBy} title={row.groupBy}>
      <label>
        <span>{t('explore.metricComposition.byLabel')}</span>
        <AutoComplete
          ref={input}
          onInputKeyDown={event => {
            // Chromium clears search inputs on Escape, even as the suggestion list closes.
            if (event.key === 'Escape' && !event.nativeEvent.isComposing) event.preventDefault();
          }}
          aria-label={`${row.refId} ${t('exploreMetric.groupBy')}`}
          value={row.groupBy ?? ''}
          placeholder={t('explore.metricComposition.groupPlaceholder')}
          options={keys?.map(value => ({ value })) ?? []}
          onChange={onChange}
        />
      </label>
      {row.groupBy && (
        <Button
          type="text"
          icon={<CloseOutlined aria-hidden />}
          aria-label={clear}
          title={clear}
          onClick={() => {
            onChange('');
            input.current?.focus();
          }}
        />
      )}
    </div>
  );
}
