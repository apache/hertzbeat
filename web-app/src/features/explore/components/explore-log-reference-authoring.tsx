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

import { CloseOutlined } from '@ant-design/icons';
import { Button, Select } from 'antd';
import type { TFunction } from 'i18next';
import type { LogFacetField } from '../model/explore-log-facets';
import { referenceLogField, type LogReferenceFilter } from '../model/explore-log-reference-filter';
import { SubqueryMain } from './explore-log-subquery-authoring';
import { fieldLabel } from './log-subquery-field-label';
import styles from './explore-log-subquery-authoring.module.css';

type Props = {
  value: LogReferenceFilter;
  t: TFunction;
  fields: LogFacetField[];
  tables: { name: string; primaryKey: string }[];
  columns: string[];
  loading: boolean;
  unavailable: boolean;
  invalid: boolean;
  more: (() => void) | undefined;
  onChange: (next: LogReferenceFilter) => void;
  remove: () => void;
};

export function ExploreLogReferenceAuthoring(props: Props) {
  const { value, t, onChange } = props;
  const ids = new Set([value.mainField, ...props.fields.map(field => field.id)]);
  const fields = [...ids].filter(referenceLogField).map(id => ({ value: id, label: fieldLabel(id, t) }));
  return (
    <div className={styles.root} role="group" aria-label={t('explore.referenceTables.join')}>
      <div className={styles.line}>
        <Select<string>
          className={styles.tableName ?? ''}
          showSearch
          optionFilterProp="label"
          aria-label={t('explore.referenceTables.table')}
          placeholder={t('explore.referenceTables.table')}
          popupMatchSelectWidth={false}
          value={value.reference.table || null}
          loading={props.loading}
          options={props.tables.map(({ name }) => ({ value: name, label: name }))}
          onChange={table =>
            onChange({
              ...value,
              reference: { table, column: props.tables.find(item => item.name === table)?.primaryKey ?? '' }
            })
          }
        />
        {props.more && (
          <Button type="link" disabled={props.loading} onClick={props.more}>
            {t('explore.referenceTables.more')}
          </Button>
        )}
        <SubqueryMain value={value} options={fields} t={t} onChange={onChange} />
        <Select<string>
          className={styles.field ?? ''}
          showSearch
          optionFilterProp="label"
          aria-label={t('explore.referenceTables.column')}
          placeholder={t('explore.referenceTables.column')}
          popupMatchSelectWidth={false}
          value={value.reference.column || null}
          disabled={!props.columns.length}
          options={props.columns.map(column => ({ value: column, label: column }))}
          onChange={column => onChange({ ...value, reference: { ...value.reference, column } })}
        />
        <Button
          type="text"
          icon={<CloseOutlined aria-hidden />}
          onClick={props.remove}
          aria-label={t('explore.referenceTables.remove')}
        />
      </div>
      {props.unavailable && <p role="alert">{t('explore.referenceTables.unavailable')}</p>}
      {props.invalid && <p role="alert">{t('explore.logSubquery.invalid')}</p>}
    </div>
  );
}
