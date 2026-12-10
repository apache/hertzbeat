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

import { Input } from 'antd';
import { useTranslation } from 'react-i18next';
import { NodeField } from './node-field';
export { NodeField } from './node-field';
import { safeText, stopCanvasEvent } from './node-field-values';

export function ConditionNodeFields() {
  const { t } = useTranslation();
  return (
    <div className="inspection-flow__condition">
      <span data-port-id="in" data-port-type="input" className="inspection-flow__condition-input" />
      <span>{t('inspection.allAssertionsPass')}</span>
      <div className="inspection-flow__branch">
        {t('inspection.branchPass')}
        <span data-port-id="pass" data-port-type="output" />
      </div>
      <div className="inspection-flow__branch">
        {t('inspection.branchFail')}
        <span data-port-id="fail" data-port-type="output" />
      </div>
    </div>
  );
}

export function AssertionNodeFields({
  data,
  update
}: {
  data: Record<string, unknown>;
  update: (data: Record<string, unknown>) => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      <NodeField label={t('inspection.assertion')} required>
        <Input.TextArea
          aria-label={t('inspection.assertion')}
          value={safeText(data.prompt)}
          rows={3}
          {...(safeText(data.prompt) ? {} : { status: 'error' as const })}
          onMouseDown={stopCanvasEvent}
          onClick={stopCanvasEvent}
          onChange={event => update({ prompt: event.target.value })}
        />
      </NodeField>
      <NodeField label={t('inspection.extractionPrompt')}>
        <Input.TextArea
          aria-label={t('inspection.extractionPrompt')}
          value={safeText(data.extractionPrompt)}
          rows={2}
          maxLength={500}
          onMouseDown={stopCanvasEvent}
          onClick={stopCanvasEvent}
          onChange={event => update({ extractionPrompt: event.target.value })}
        />
      </NodeField>
    </>
  );
}
