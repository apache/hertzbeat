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

import { Select } from 'antd';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isFrontendActivityLabel, type ServiceFrontendActivity } from '@/shared/navigation/service-frontend-activity';
import type { ServiceFrontendImpact } from '../model/service-frontend-impact';
import styles from './frontend-activity.module.css';

type Field = keyof ServiceFrontendActivity;
const facetsFor = { journey: 'journeys', operation: 'operations', view: 'views' } as const;
const fields = ['journey', 'operation', 'view'] as const;

export function FrontendActivityFilters({
  selection,
  facets,
  select
}: {
  selection: ServiceFrontendActivity;
  facets: ServiceFrontendImpact['facets'] | undefined;
  select: (next: ServiceFrontendActivity) => void;
}) {
  function change(field: Field, value: string | undefined) {
    if (field === 'journey') select({ journey: value });
    else if (field === 'operation') select({ journey: selection.journey, operation: value });
    else select({ ...selection, view: value });
  }
  return (
    <div className={styles.filters}>
      {fields.map(field => (
        <ActivityFilter
          key={field}
          field={field}
          value={selection[field]}
          options={facets?.[facetsFor[field]] ?? []}
          change={value => change(field, value)}
        />
      ))}
    </div>
  );
}

function ActivityFilter({
  field,
  value,
  options,
  change
}: {
  field: Field;
  value: string | undefined;
  options: string[];
  change: (value: string | undefined) => void;
}) {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const id = useId();
  const exact = search.trim();
  const candidates = [...new Set([...(value ? [value] : []), ...options])];
  const choices = candidates.map(option => ({ value: option, label: option }));
  if (isFrontendActivityLabel(field, exact) && !candidates.includes(exact))
    choices.push({
      value: exact,
      label: t('services.frontendActivity.exact', { value: exact })
    });
  return (
    <div className={styles.filter}>
      <label htmlFor={id}>{t('services.frontendActivity.' + field)}</label>
      <Select<string>
        id={id}
        allowClear
        value={value ?? null}
        placeholder={t('services.frontendActivity.all')}
        showSearch
        searchValue={search}
        onSearch={setSearch}
        optionFilterProp="label"
        popupMatchSelectWidth={false}
        classNames={{ popup: { root: styles.options ?? '' } }}
        onChange={next => {
          setSearch('');
          change(next);
        }}
        options={choices}
        onOpenChange={open => {
          if (!open) setSearch('');
        }}
      />
    </div>
  );
}
