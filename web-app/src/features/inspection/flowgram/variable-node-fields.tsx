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
import { Button, Input, Space, Select, Tag, Alert } from 'antd';
import { useTranslation } from 'react-i18next';
import { useSharedVariableCatalog } from '@/features/shared-variables';
import { stopCanvasEvent } from './node-field-values';
import { variableNameValid, variableRows, type PlanVariable } from './workflow-materials';
type Props = { data: Record<string, unknown>; update: (patch: Record<string, unknown>) => void };
export function VariableNodeFields({ data, update }: Props) {
  const { t } = useTranslation();
  const rows = variableRows(data);
  const replace = (next: PlanVariable[]) => update({ editorVariables: next });
  return (
    <div className="inspection-flow__materials" onMouseDown={stopCanvasEvent} onClick={stopCanvasEvent}>
      <span className="inspection-flow__field-label">{t('inspection.variables.title')}</span>
      <p className="inspection-flow__node-subtitle">{t('inspection.variables.hint')}</p>
      {rows.map((row, index) => (
        <VariableRow
          key={index}
          row={row}
          valid={variableNameValid(row.name) && rows.filter(item => item.name === row.name).length === 1}
          change={patch => replace(rows.map((item, position) => (position === index ? { ...item, ...patch } : item)))}
          remove={() => replace(rows.filter((_, position) => position !== index))}
        />
      ))}
      <Button
        size="small"
        disabled={rows.length >= 16}
        onClick={() => replace([...rows, { name: '', text: '', valueType: 'TEXT' }])}
      >
        {t('inspection.variables.add')}
      </Button>
      <SharedVariablePicker rows={rows} replace={replace} />
    </div>
  );
}
function VariableRow({
  row,
  valid,
  change,
  remove
}: {
  row: PlanVariable;
  valid: boolean;
  change: (patch: Partial<PlanVariable>) => void;
  remove: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Space direction="vertical" size={4} className="inspection-flow__variable">
      <Space.Compact block>
        <Input
          aria-label={t('inspection.variables.name')}
          value={row.name}
          maxLength={32}
          status={valid ? '' : 'error'}
          onChange={e => change({ name: e.target.value })}
        />
        <Button aria-label={t('inspection.variables.remove')} onClick={remove}>
          ×
        </Button>
      </Space.Compact>
      {row.sharedRef ? (
        <>
          <Tag>{t('sharedVariables.bound', { version: row.sharedRef.split('@')[1] })}</Tag>
          <Input aria-label={t('inspection.variables.text')} value={row.text} readOnly />
        </>
      ) : (
        <>
          <Select
            aria-label={t('sharedVariables.type')}
            value={row.valueType ?? 'TEXT'}
            onChange={value => change({ valueType: value, text: value === 'BOOLEAN' ? 'false' : '' })}
            options={['TEXT', 'NUMBER', 'BOOLEAN'].map(value => ({
              value,
              label: t(`sharedVariables.types.${value}`)
            }))}
          />
          <Input
            aria-label={t('inspection.variables.text')}
            value={row.text}
            maxLength={500}
            onChange={e => change({ text: e.target.value })}
          />
        </>
      )}
    </Space>
  );
}
function SharedVariablePicker({ rows, replace }: { rows: PlanVariable[]; replace: (rows: PlanVariable[]) => void }) {
  const { t } = useTranslation();
  const query = useSharedVariableCatalog();
  return (
    <>
      {query.isError && <Alert type="error" message={t('sharedVariables.errors.REQUEST_FAILED')} />}
      <Select
        aria-label={t('sharedVariables.choose')}
        placeholder={t('sharedVariables.choose')}
        value={undefined}
        showSearch
        optionFilterProp="label"
        loading={query.isPending}
        disabled={rows.length >= 16}
        options={(query.data ?? []).map(item => ({
          value: item.reference,
          label: `${item.name} · ${t(`sharedVariables.types.${item.type}`)} · v${item.version}`,
          disabled: rows.some(row => row.name === item.name)
        }))}
        onChange={reference => {
          const selected = query.data?.find(item => item.reference === reference);
          if (selected)
            replace([
              ...rows,
              {
                name: selected.name,
                text: String(JSON.parse(selected.valueJson)),
                valueType: selected.type,
                sharedRef: selected.reference
              }
            ]);
        }}
      />
    </>
  );
}
