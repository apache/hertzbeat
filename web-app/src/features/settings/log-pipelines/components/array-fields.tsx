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

import { Input } from 'antd';
import { useTranslation } from 'react-i18next';
import { arrayOperation, arrayOperations, type ArrayOperation, type ArrayProcessor } from '../model/array-processor';
import styles from './log-pipelines.module.css';

type TextFieldProps = {
  label: string;
  id: string;
  value: string;
  change: (v: string) => void;
  optional?: boolean;
  limit?: number;
};
export function ArrayText({ label, id, value, change, optional = false, limit = 200 }: TextFieldProps) {
  return (
    <label>
      {label}
      <Input
        data-testid={id}
        value={value}
        required={!optional}
        maxLength={limit}
        onChange={event => change(event.target.value)}
      />
    </label>
  );
}
export function ArrayFlag({
  label,
  id,
  value,
  change
}: {
  label: string;
  id: string;
  value: boolean;
  change: (v: boolean) => void;
}) {
  return (
    <div className={styles.flags}>
      <label>
        <input type="checkbox" data-testid={id} checked={value} onChange={e => change(e.target.checked)} />
        {label}
      </label>
    </div>
  );
}
type ArrayFieldsProps = { value: ArrayProcessor; change: (next: ArrayProcessor) => void };

function OperationSelect({ value, change }: ArrayFieldsProps) {
  const { t } = useTranslation();
  return (
    <label>
      {t('logPipelines.arrayFields.operation')}
      <select
        data-testid="processor-array-operation"
        value={value.operation}
        onChange={e => change(arrayOperation(e.target.value as ArrayOperation, value.source, value.target ?? ''))}
      >
        {arrayOperations.map(op => (
          <option key={op} value={op}>
            {t('logPipelines.arrayFields.' + op)}
          </option>
        ))}
      </select>
    </label>
  );
}

export function ArrayFields({ value, change }: ArrayFieldsProps) {
  const { t } = useTranslation();
  return (
    <>
      <OperationSelect value={value} change={change} />
      {value.operation === 'select' && (
        <ArrayText
          label={t('logPipelines.arrayFields.filter')}
          id="processor-array-filter"
          limit={1024}
          value={value.filter}
          change={filter => change({ ...value, filter })}
        />
      )}
      {value.operation === 'key-value' && (
        <ArrayText
          label={t('logPipelines.arrayFields.key')}
          id="processor-array-key"
          value={value.keyToExtract}
          change={keyToExtract => change({ ...value, keyToExtract })}
        />
      )}
      {(value.operation === 'key-value' || value.operation === 'select') && (
        <ArrayText
          label={t('logPipelines.arrayFields.value')}
          id="processor-array-value"
          value={value.valueToExtract}
          change={valueToExtract => change({ ...value, valueToExtract })}
        />
      )}
      <ArrayText
        label={t(value.operation === 'key-value' ? 'logPipelines.arrayFields.optionalTarget' : 'logPipelines.target')}
        id="processor-target"
        optional={value.operation === 'key-value'}
        value={value.target ?? ''}
        change={target =>
          change(value.operation === 'key-value' ? { ...value, target: target || undefined } : { ...value, target })
        }
      />
      {value.operation === 'append' && (
        <ArrayFlag
          label={t('logPipelines.preserve')}
          id="processor-preserve"
          value={value.preserveSource}
          change={preserveSource => change({ ...value, preserveSource })}
        />
      )}
      {value.operation === 'key-value' && (
        <ArrayFlag
          label={t('logPipelines.override')}
          id="processor-override"
          value={value.overrideTarget}
          change={overrideTarget => change({ ...value, overrideTarget })}
        />
      )}
    </>
  );
}
