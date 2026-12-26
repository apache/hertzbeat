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

import { Segmented, Select } from 'antd';
import { useTranslation } from 'react-i18next';
import type { TraceView } from '../model/explore-trace-view';
import styles from './explore-trace-population.module.css';

export function TraceResultsToolbar({ view }: { view: { view: TraceView; onChange: (next: TraceView) => void } }) {
  const { t } = useTranslation();
  const selected = view.view,
    change = view.onChange;
  const showList = selected.mode === 'list';
  return (
    <div className={styles.toolbar} data-trace-view-toolbar>
      <Select
        aria-label={t('exploreTrace.analytics.population')}
        value={selected.population}
        options={(['matched_traces', 'matched_spans'] as const).map(value => ({
          value,
          label: t(`exploreTrace.analytics.${value}`)
        }))}
        onChange={population => change({ ...selected, population })}
      />
      <Segmented
        aria-label={t('exploreTrace.analytics.representation')}
        value={selected.mode}
        options={(['list', 'groups'] as const).map(value => ({ value, label: t(`exploreTrace.analytics.${value}`) }))}
        onChange={mode => change({ ...selected, mode })}
      />
      {!showList && (
        <Select
          aria-label={t('exploreTrace.analytics.groupBy')}
          value={selected.groupBy}
          options={(['serviceName', 'operationName', 'environment'] as const).map(value => ({
            value,
            label: t(`exploreTrace.analytics.fields.${value}`)
          }))}
          onChange={groupBy => change({ ...selected, groupBy })}
        />
      )}
    </div>
  );
}
