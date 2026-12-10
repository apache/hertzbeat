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

import { Input, Select } from 'antd';
import { useTranslation } from 'react-i18next';
import { NodeField } from './inspection-node-fields';
import { safeText, stopCanvasEvent } from './node-field-values';

export function ReadCheckNodeFields({
  data,
  update
}: {
  data: Record<string, unknown>;
  update: (data: Record<string, unknown>) => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      <p>{t('inspection.readCheck.help')}</p>
      {(['monitorId', 'metrics', 'field', 'expected', 'maxAgeMs'] as const).map(key => (
        <NodeField key={key} label={t(`inspection.readCheck.${key}`)} required>
          <Input
            aria-label={t(`inspection.readCheck.${key}`)}
            value={key === 'maxAgeMs' ? Number(data[key]) || 60000 : safeText(data[key])}
            maxLength={64}
            onMouseDown={stopCanvasEvent}
            onClick={stopCanvasEvent}
            onChange={event => update({ [key]: key === 'maxAgeMs' ? Number(event.target.value) : event.target.value })}
          />
        </NodeField>
      ))}
      <NodeField label={t('inspection.readCheck.operator')} required>
        <Select
          aria-label={t('inspection.readCheck.operator')}
          value={safeText(data.operator) || 'le'}
          onMouseDown={stopCanvasEvent}
          onClick={stopCanvasEvent}
          onChange={operator => update({ operator })}
          options={[
            { value: 'eq', label: '=' },
            { value: 'lt', label: '<' },
            { value: 'le', label: '≤' },
            { value: 'gt', label: '>' },
            { value: 'ge', label: '≥' }
          ]}
        />
      </NodeField>
    </>
  );
}
