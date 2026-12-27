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

import { Button, Input } from 'antd';
import { useTranslation } from 'react-i18next';
import { useMetricReferenceAccess, useReferenceTableCatalog } from '@/features/explore';
import type { LookupMapping, LookupProcessor, LookupReference } from '../model/log-processor-types';
import { LookupCsv } from './lookup-csv';
import styles from './log-pipelines.module.css';

type ReferenceSelectProps = {
  field: 'table' | 'column';
  value: string;
  options: string[];
  change: (value: string) => void;
  disabled?: boolean;
  placeholder?: string;
};

function ReferenceSelect({ field, value, options, change, disabled, placeholder }: ReferenceSelectProps) {
  const { t } = useTranslation();
  return (
    <label>
      {t('logPipelines.lookupFields.' + field)}
      <select
        required
        data-testid={'lookup-' + field}
        value={options.includes(value) ? value : ''}
        disabled={disabled}
        onChange={e => change(e.target.value)}
      >
        <option value="" disabled>
          {placeholder ?? '—'}
        </option>
        {options.map(name => (
          <option key={name}>{name}</option>
        ))}
      </select>
    </label>
  );
}

function useLookupReference(value: LookupReference) {
  const { list, selected } = useReferenceTableCatalog(value.table, useMetricReferenceAccess());
  const names = new Set(list.data?.pages.flatMap(page => page.items.map(item => item.name)));
  if (value.table) names.add(value.table);
  const columns = selected.data?.columns ?? [];
  const missingColumn = Boolean(selected.data && value.column && !columns.includes(value.column));
  return { names, columns, missingColumn, list, selected };
}

function ReferenceFields({ value, change }: { value: LookupReference; change: (next: LookupReference) => void }) {
  const { t } = useTranslation();
  const { names, columns, missingColumn, list, selected } = useLookupReference(value);
  return (
    <>
      <ReferenceSelect
        field="table"
        value={value.table}
        options={[...names]}
        placeholder={list.isSuccess && !names.size ? t('logPipelines.lookupFields.empty') : '—'}
        change={table => change({ table, column: '' })}
      />
      {list.hasNextPage && (
        <Button size="small" loading={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
          {t('logPipelines.lookupFields.more')}
        </Button>
      )}
      <ReferenceSelect
        field="column"
        value={value.column}
        options={columns}
        disabled={!selected.data || selected.isError}
        change={column => change({ ...value, column })}
      />
      {(list.isError || selected.isError) && <span role="alert">{t('logPipelines.lookupFields.unavailable')}</span>}
      {missingColumn && (
        <span role="alert">{t('logPipelines.lookupFields.missingColumn', { column: value.column })}</span>
      )}
    </>
  );
}

export function LookupFields({ value, change }: { value: LookupProcessor; change: (next: LookupProcessor) => void }) {
  const { t } = useTranslation();
  const mapping = value.lookup;
  const update = (lookup: LookupMapping) => change({ ...value, lookup });
  return (
    <>
      <label>
        {t('logPipelines.lookupFields.mode')}
        <select
          data-testid="lookup-mode"
          value={'csv' in mapping ? 'inline' : 'reference'}
          onChange={e =>
            update({
              defaultValue: mapping.defaultValue,
              ...(e.target.value === 'inline' ? { csv: '' } : { reference: { table: '', column: '' } })
            })
          }
        >
          <option value="inline">{t('logPipelines.lookupFields.inline')}</option>
          <option value="reference">{t('logPipelines.lookupFields.reference')}</option>
        </select>
      </label>
      {'csv' in mapping ? (
        <LookupCsv csv={mapping.csv} change={csv => update({ ...mapping, csv })} />
      ) : (
        <ReferenceFields value={mapping.reference} change={reference => update({ ...mapping, reference })} />
      )}
      <div className={styles.flags}>
        <label>
          <input
            type="checkbox"
            data-testid="lookup-use-default"
            checked={mapping.defaultValue !== undefined}
            onChange={e => update({ ...mapping, defaultValue: e.target.checked ? '' : undefined })}
          />
          {t('logPipelines.lookupFields.fallback')}
        </label>
        {mapping.defaultValue !== undefined && (
          <Input
            aria-label={t('logPipelines.lookupFields.fallback')}
            data-testid="lookup-default"
            maxLength={4096}
            value={mapping.defaultValue}
            onChange={e => update({ ...mapping, defaultValue: e.target.value })}
          />
        )}
      </div>
    </>
  );
}
