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
import { Input, InputNumber } from 'antd';
import { useTranslation } from 'react-i18next';
import { ChildWorkflowField } from './child-workflow-field';
import { NodeField } from './inspection-node-fields';
import { safeText, stopCanvasEvent } from './node-field-values';

export function BatchNodeFields({
  data,
  update
}: {
  data: Record<string, unknown>;
  update: (patch: Record<string, unknown>) => void;
}) {
  const { t } = useTranslation();
  return (
    <div onMouseDown={stopCanvasEvent} onClick={stopCanvasEvent}>
      <NodeField label={t('inspection.workflow.itemsVariable')} required>
        <Input
          aria-label={t('inspection.workflow.itemsVariable')}
          value={safeText(data.itemsVariable)}
          onChange={e => update({ itemsVariable: e.target.value })}
        />
      </NodeField>
      <NodeField label={t('inspection.workflow.itemInput')} required>
        <Input
          aria-label={t('inspection.workflow.itemInput')}
          value={safeText(data.itemInput)}
          onChange={e => update({ itemInput: e.target.value })}
        />
      </NodeField>
      <NodeField label={t('inspection.workflow.concurrency')} required>
        <InputNumber
          aria-label={t('inspection.workflow.concurrency')}
          min={1}
          max={4}
          value={Number(data.concurrency) || 1}
          onChange={value => update({ concurrency: value ?? 1 })}
        />
      </NodeField>
      <p className="inspection-flow__node-subtitle">{t('inspection.workflow.batchHelp')}</p>
      <ChildWorkflowField data={data} update={update} />
    </div>
  );
}
