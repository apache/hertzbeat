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

import { Button, Input, Select } from 'antd';
import type { TFunction } from 'i18next';

import { patternFieldLabel, type observedPatternFields, type PatternSettings } from '../model/log-pattern-fields';
import styles from './log-pattern-controls.module.css';

export function PatternFields({
  fields,
  settings,
  change,
  t
}: {
  fields: ReturnType<typeof observedPatternFields>;
  settings: PatternSettings;
  change: (value: PatternSettings) => void;
  t: TFunction;
}) {
  const options = (ids: string[]) => ids.map(value => ({ value, label: patternFieldLabel(value, t) }));
  return (
    <div className={styles.fields}>
      <label>
        {t('explore.logPatterns.clusterField')}
        <Select
          showSearch
          optionFilterProp="label"
          aria-label={t('explore.logPatterns.clusterField')}
          value={settings.source}
          options={options(fields.sources)}
          onChange={source => change({ ...settings, source })}
        />
      </label>
      <label>
        {t('explore.logPatterns.groupFields')}
        <Select
          mode="multiple"
          allowClear
          showSearch
          optionFilterProp="label"
          aria-label={t('explore.logPatterns.groupFields')}
          value={settings.groupBy}
          options={options(fields.dimensions)}
          onChange={groupBy => change({ ...settings, groupBy })}
        />
      </label>
    </div>
  );
}

export function PatternPager({
  page,
  size,
  total,
  onPage,
  t
}: {
  page: number;
  size: number;
  total: number;
  onPage: (page: number) => void;
  t: TFunction;
}) {
  const pages = Math.ceil(total / size);
  if (pages <= 1) return null;
  return (
    <div className={styles.pager}>
      <Button size="small" disabled={page === 0} onClick={() => onPage(page - 1)}>
        {t('explore.logTransactions.previous')}
      </Button>
      <span>{t('explore.logPatterns.page', { page: page + 1, total: pages })}</span>
      <Button size="small" disabled={page + 1 === pages} onClick={() => onPage(page + 1)}>
        {t('explore.logTransactions.next')}
      </Button>
    </div>
  );
}

export function PatternSearch({
  label,
  value,
  change
}: {
  label: string;
  value: string;
  change: (value: string) => void;
}) {
  return <Input aria-label={label} placeholder={label} value={value} onChange={event => change(event.target.value)} />;
}

type Filters = { rarest: boolean; filter: string };

export function PatternFilters({
  total,
  size,
  t,
  value,
  change
}: {
  total: number;
  size: number;
  t: TFunction;
  value: Filters;
  change: (value: Filters) => void;
}) {
  if (total <= 1) return null;
  return (
    <div className={styles.patternFilters}>
      <Button aria-pressed={value.rarest} onClick={() => change({ ...value, rarest: !value.rarest })}>
        {t('explore.logPatterns.rarest')}
      </Button>
      {total > size && (
        <PatternSearch
          label={t('explore.logPatterns.findPattern')}
          value={value.filter}
          change={filter => change({ ...value, filter })}
        />
      )}
    </div>
  );
}
