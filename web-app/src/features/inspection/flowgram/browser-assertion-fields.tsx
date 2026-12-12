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
import type { WorkflowJSON } from '@flowgram.ai/free-layout-editor';
import { useTranslation } from 'react-i18next';
import { assertionMode } from '../model/browser-assertion';
import { AssertionModeField, AssertionTargetFields } from '../components/assertion-input-fields';
import { hasPrecedingModelActions } from './browser-check-groups';
import { AssertionNodeFields } from './inspection-node-fields';
import { NodeModelProfileField } from './model-profile-field';
import { safeText } from './node-field-values';

type Fields = { data: Record<string, unknown>; update: (patch: Record<string, unknown>) => void };

export function BrowserAssertionFields({
  data,
  update,
  workflow,
  nodeId,
  modelButtonType = 'link'
}: Fields & { workflow: WorkflowJSON; nodeId: string; modelButtonType?: 'link' | 'default' }) {
  const { t } = useTranslation();
  const mode = assertionMode(data.assertionMode);
  return (
    <>
      <AssertionModeField mode={mode} onChange={assertionMode => update({ assertionMode })} />
      {(mode === 'assert' || (mode && hasPrecedingModelActions(workflow, nodeId))) && (
        <NodeModelProfileField
          nodeId={nodeId}
          data={data}
          update={update}
          capability="VISION"
          buttonType={modelButtonType}
        />
      )}
      {mode === 'assert' && <AssertionNodeFields data={data} update={update} />}
      {mode && mode !== 'assert' && (
        <>
          <AssertionTargetFields
            mode={mode}
            target={data[mode]}
            status={data.assertRequestStatus}
            onTarget={target => update({ [mode]: target })}
            onStatus={assertRequestStatus => update({ assertRequestStatus })}
          />
          {safeText(data.extractionPrompt).trim() && <p>{t('inspection.assertionMode.visualExtractionOnly')}</p>}
        </>
      )}
    </>
  );
}
