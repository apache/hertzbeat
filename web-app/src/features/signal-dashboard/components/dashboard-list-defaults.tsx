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

import { Checkbox, Input, Select } from 'antd';
import { useTranslation } from 'react-i18next';
import type { HertzBeatDashboardDocument } from '@/platform/perses';
type Variable = HertzBeatDashboardDocument['spec']['variables'][number];
type ListVariable = Extract<Variable, { kind: 'ListVariable' }>;
export function ListDefaults({
  variable,
  change,
  disabled
}: {
  variable: ListVariable;
  change: (v: Variable) => void;
  disabled: boolean;
}) {
  const { t } = useTranslation();
  const { spec } = variable;
  const values = spec.plugin.spec.values;
  const patch = (fields: Partial<ListVariable['spec']>) => change({ ...variable, spec: { ...spec, ...fields } });
  return (
    <>
      <label>
        {t('signalDashboard.staticValues')}
        <Input.TextArea
          value={values.join('\n')}
          disabled={disabled}
          onChange={event =>
            patch({ plugin: { kind: 'StaticListVariable', spec: { values: event.target.value.split('\n') } } })
          }
        />
      </label>
      <Checkbox
        checked={spec.allowMultiple}
        disabled={disabled}
        onChange={({ target }) =>
          patch({
            allowMultiple: target.checked,
            defaultValue:
              !target.checked && Array.isArray(spec.defaultValue) ? (spec.defaultValue[0] ?? '') : spec.defaultValue
          })
        }
      >
        {t('signalDashboard.multiple')}
      </Checkbox>
      <Checkbox
        checked={spec.allowAllValue}
        disabled={disabled}
        onChange={({ target }) =>
          patch({
            allowAllValue: target.checked,
            defaultValue: !target.checked && spec.defaultValue === '$__all' ? (values[0] ?? '') : spec.defaultValue
          })
        }
      >
        {t('signalDashboard.allowAll')}
      </Checkbox>
      <ListDefaultValue {...{ spec, disabled, patch }} />
    </>
  );
}

function ListDefaultValue({
  spec,
  disabled,
  patch
}: {
  spec: ListVariable['spec'];
  disabled: boolean;
  patch: (fields: Partial<ListVariable['spec']>) => void;
}) {
  const { t } = useTranslation();
  const values = spec.plugin.spec.values;
  return (
    <label>
      {t('signalDashboard.defaultValue')}
      <Select
        {...(spec.allowMultiple ? { mode: 'multiple' as const } : {})}
        disabled={disabled}
        value={
          spec.allowMultiple && !Array.isArray(spec.defaultValue)
            ? spec.defaultValue
              ? [spec.defaultValue]
              : []
            : spec.defaultValue
        }
        options={[
          ...(spec.allowAllValue ? [{ value: '$__all', label: t('signalDashboard.allValues') }] : []),
          ...values.map(value => ({ value, label: value }))
        ]}
        onChange={value => patch({ defaultValue: Array.isArray(value) && value.includes('$__all') ? '$__all' : value })}
      />
    </label>
  );
}
