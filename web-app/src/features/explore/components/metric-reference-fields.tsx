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
import { useTranslation } from 'react-i18next';
import type { MetricReferenceJoin } from '@/shared/query-context/metric-reference-join';
import styles from './explore-metric-plan-editor.module.css';

type Props = {
  draft: MetricReferenceJoin;
  groups: string[];
  listed: string[];
  columns: string[] | undefined;
  loadingTables: boolean;
  loadingColumns: boolean;
  change: (draft: MetricReferenceJoin) => void;
};
const options = (names: string[]) => names.map(value => ({ value, label: value }));

export function MetricReferenceFields(props: Props) {
  const { t } = useTranslation();
  const { draft, groups, listed, change } = props;
  const names = Array.from(new Set(draft.table ? [...listed, draft.table] : listed));
  return (
    <div className={styles.options}>
      <label>
        <span>{t('explore.referenceTables.table')}</span>
        <Select<string>
          aria-label={t('explore.referenceTables.table')}
          showSearch
          loading={props.loadingTables}
          value={draft.table}
          options={options(names)}
          onChange={name => change({ ...draft, table: name, column: '', columns: [] })}
        />
      </label>
      <label>
        <span>{t('explore.referenceTables.mode')}</span>
        <Select<MetricReferenceJoin['type']>
          aria-label={t('explore.referenceTables.mode')}
          value={draft.type}
          options={(['left', 'inner'] as const).map(value => ({ value, label: t('explore.referenceTables.' + value) }))}
          onChange={type => change({ ...draft, type })}
        />
      </label>
      <label>
        <span>{t('explore.referenceTables.field')}</span>
        <Select<string>
          aria-label={t('explore.referenceTables.field')}
          value={draft.field}
          options={options(groups)}
          onChange={field => change({ ...draft, field })}
        />
      </label>
      <ReferenceColumnFields {...props} />
    </div>
  );
}

function ReferenceColumnFields({ draft, groups, columns, loadingColumns, change }: Props) {
  const { t } = useTranslation();
  const output = (columns ?? []).filter(
    name => !groups.includes(name) || (name === draft.field && name === draft.column)
  );
  return (
    <>
      <label>
        <span>{t('explore.referenceTables.column')}</span>
        <Select<string>
          aria-label={t('explore.referenceTables.column')}
          loading={loadingColumns}
          disabled={!columns}
          value={draft.column}
          options={options(columns ?? [])}
          onChange={column => change({ ...draft, column })}
        />
      </label>
      <label>
        <span>{t('explore.referenceTables.columns')}</span>
        <Select<string[]>
          mode="multiple"
          aria-label={t('explore.referenceTables.columns')}
          disabled={!columns}
          value={draft.columns}
          options={options(output)}
          onChange={columns => change({ ...draft, columns })}
        />
      </label>
    </>
  );
}
