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
import { Input } from 'antd';
import { useTranslation } from 'react-i18next';
import { BrowserAssertionFields } from '../flowgram/browser-assertion-fields';
import { BasicPageReadiness } from './basic-page-readiness';
import { readinessFields } from '../model/workflow-readiness';
import { linearNodeData, type LinearStep } from '../flowgram/linear-workflow';
import { safeText } from '../flowgram/node-field-values';
import { OperationTarget } from '../flowgram/operation-list-fields';
import styles from './linear-workflow-editor.module.css';

type Props = {
  step: LinearStep;
  workflow: WorkflowJSON;
  update: (patch: Record<string, unknown>) => void;
};

const readinessLabels = {
  readyText: 'inspection.assertionMode.assertText',
  readySelector: 'inspection.assertionTarget.assertElement',
  readyRequestPath: 'inspection.assertionTarget.assertRequest'
};
export function LinearStepFields({ step, workflow, update }: Props) {
  const { t } = useTranslation();
  const { node } = step;
  const data = linearNodeData(node);
  if (step.kind === 'operation') return <OperationTarget operation={step.operation} onChange={update} />;
  if (node.type === 'openPage')
    return (
      <label className={styles.field}>
        {t('inspection.targetUrl')}
        <Input
          type="url"
          value={safeText(data.targetUrl)}
          onChange={event => update({ targetUrl: event.target.value })}
        />
      </label>
    );
  if (node.type === 'pageReady')
    return (
      <>
        <BasicPageReadiness data={data} update={update} />
        <div className={styles.readiness}>
          {readinessFields.map(key => (
            <label key={key} className={styles.field}>
              {t(readinessLabels[key])}
              <Input
                value={safeText(data[key])}
                maxLength={500}
                onChange={event => update({ [key]: event.target.value })}
              />
            </label>
          ))}
        </div>
      </>
    );
  if (node.type === 'naturalCheck')
    return (
      <div className={styles.assertion}>
        <BrowserAssertionFields
          nodeId={node.id}
          data={data}
          workflow={workflow}
          update={update}
          modelButtonType="default"
        />
      </div>
    );
  return null;
}
