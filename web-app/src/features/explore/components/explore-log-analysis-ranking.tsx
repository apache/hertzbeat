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

import { Select } from 'antd';
import type { TFunction } from 'i18next';
import type { LogAnalysisState } from '@/platform/perses';
import styles from './explore-log-analysis.module.css';
export function AnalysisRanking({
  value,
  onChange,
  t
}: {
  value: LogAnalysisState;
  onChange: (value: LogAnalysisState) => void;
  t: TFunction;
}) {
  return (
    <span className={styles.dimension}>
      <label>
        {t('explore.logAnalysis.order')}
        <Select<LogAnalysisState['order']>
          aria-label={t('explore.logAnalysis.order')}
          value={value.order}
          onChange={order => onChange({ ...value, order })}
          options={[
            { value: value.measure ? 'measure-desc' : 'count-desc', label: t('explore.logAnalysis.top') },
            { value: value.measure ? 'measure-asc' : 'count-asc', label: t('explore.logAnalysis.bottom') }
          ]}
        />
      </label>
      {!value.grouping && (
        <label>
          {t('explore.logAnalysis.limit')}
          <Select<number>
            aria-label={t('explore.logAnalysis.limit')}
            value={value.limit}
            onChange={limit => onChange({ ...value, limit })}
            options={[...new Set([5, 10, 20, 50, 100, value.limit])]
              .sort((a, b) => a - b)
              .map(limit => ({ value: limit, label: limit }))}
          />
        </label>
      )}
      <label>
        {t('explore.logAnalysis.minCount')}
        <input
          type="number"
          min={1}
          max={1_000_000}
          value={value.minCount}
          onChange={event => {
            const count = Number(event.target.value);
            if (Number.isInteger(count) && count >= 1 && count <= 1_000_000) onChange({ ...value, minCount: count });
          }}
        />
      </label>
    </span>
  );
}
