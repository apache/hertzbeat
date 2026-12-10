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

import { Button, Input, Select, Space } from 'antd';
import { useTranslation } from 'react-i18next';
import { safeText, stopCanvasEvent } from './node-field-values';
import {
  changeBrowserOperationKind,
  RECORDED_ACTION_TYPES,
  type BrowserOperation,
  type RecordedStep
} from '../model/browser-actions';
import { RecordingStepFields } from '../components/recording-step-fields';

type Operation = Record<string, unknown>;

export function OperationListFields({
  data,
  update
}: {
  data: Record<string, unknown>;
  update: (data: Record<string, unknown>) => void;
}) {
  const { t } = useTranslation();
  const operations = Array.isArray(data.operations) ? (data.operations as Operation[]) : [];
  const updateOperation = (index: number, patch: Operation) => {
    update({
      operations: operations.map((operation, itemIndex) =>
        itemIndex === index
          ? Object.fromEntries(Object.entries({ ...operation, ...patch }).filter(([, value]) => value !== undefined))
          : operation
      )
    });
  };
  return (
    <Space direction="vertical" size={6} className="inspection-flow__node-fields">
      <span className="inspection-flow__field-label">{t('inspection.node.actions')}</span>
      {operations.map((operation, index) => (
        <OperationRow
          key={index}
          operation={operation}
          canRemove={operations.length > 1}
          onChange={patch => updateOperation(index, patch)}
          onKindChange={kind =>
            update({
              operations: operations.map((value, row) =>
                row === index ? changeBrowserOperationKind(value as BrowserOperation, kind) : value
              )
            })
          }
          onRemove={() => update({ operations: operations.filter((_, itemIndex) => itemIndex !== index) })}
        />
      ))}
      <Button
        size="small"
        onMouseDown={stopCanvasEvent}
        onClick={event => {
          stopCanvasEvent(event);
          if (operations.length < 12) update({ operations: [...operations, { kind: 'wait', target: '' }] });
        }}
      >
        {t('inspection.addOperation')}
      </Button>
    </Space>
  );
}

function OperationRow({
  operation,
  canRemove,
  onChange,
  onKindChange,
  onRemove
}: {
  operation: Operation;
  canRemove: boolean;
  onChange: (patch: Operation) => void;
  onKindChange: (kind: BrowserOperation['kind']) => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Space size={4} className="inspection-flow__operation">
      <Select<BrowserOperation['kind']>
        aria-label={t('inspection.operation')}
        value={(safeText(operation.kind) || 'wait') as BrowserOperation['kind']}
        onMouseDown={stopCanvasEvent}
        onClick={stopCanvasEvent}
        onChange={onKindChange}
        options={[
          { value: 'wait', label: t('inspection.waitFor') },
          ...RECORDED_ACTION_TYPES.map(value => ({ value, label: t(`inspection.recorder.action.${value}`) }))
        ]}
      />
      <OperationTarget operation={operation} onChange={onChange} />
      <Button
        size="small"
        aria-label={t('inspection.removeOperation')}
        disabled={!canRemove}
        onMouseDown={stopCanvasEvent}
        onClick={event => {
          stopCanvasEvent(event);
          onRemove();
        }}
      >
        ×
      </Button>
    </Space>
  );
}

export function OperationTarget({
  operation,
  onChange
}: {
  operation: Operation;
  onChange: (patch: Operation) => void;
}) {
  const { t } = useTranslation();
  if (RECORDED_ACTION_TYPES.some(kind => kind === operation.kind)) {
    const { kind, ...fields } = operation;
    return (
      <div onMouseDown={stopCanvasEvent} onClick={stopCanvasEvent}>
        <RecordingStepFields
          step={{ ...fields, type: kind } as RecordedStep}
          disabled={false}
          change={({ type, ...value }) => onChange({ ...value, kind: type })}
        />
      </div>
    );
  }
  return (
    <Space direction="vertical" size={4} className="inspection-flow__node-fields">
      <Input
        aria-label={t('inspection.operationTarget')}
        value={safeText(operation.target)}
        {...(safeText(operation.target) ? {} : { status: 'error' as const })}
        onMouseDown={stopCanvasEvent}
        onClick={stopCanvasEvent}
        onChange={event => onChange({ target: event.target.value })}
      />
    </Space>
  );
}
