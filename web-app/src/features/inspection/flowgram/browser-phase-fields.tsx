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
import { BasicPageReadiness } from '../components/basic-page-readiness';
import { ReplayProfileControl } from '../components/replay-profile-control';
import { Input } from 'antd';
import { useTranslation } from 'react-i18next';
import { NodeField } from './node-field';
import { safeText, stopCanvasEvent } from './node-field-values';
import { BrowserSessionField } from './browser-session-field';
import { CredentialField } from './credential-field';
import { ModelProfileField } from './model-profile-field';
import { loginProfileRequired, savedSessionRef } from './login-mode';
import { VariableNodeFields } from './variable-node-fields';
import { ScheduleNodeFields } from './schedule-node-fields';

export function BrowserPhaseFields({
  type,
  data,
  update,
  replaySteps
}: {
  replaySteps?: { type: string; target: string; value?: string | undefined }[] | undefined;
  type: 'openPage' | 'signIn' | 'pageReady';
  data: Record<string, unknown>;
  update: (data: Record<string, unknown>) => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      {type === 'openPage' && (
        <NodeField label={t('inspection.targetUrl')} required>
          <Input
            aria-label={t('inspection.targetUrl')}
            value={safeText(data.targetUrl)}
            placeholder="https://…"
            onMouseDown={stopCanvasEvent}
            onChange={event => update({ targetUrl: event.target.value })}
          />
        </NodeField>
      )}
      {type === 'signIn' && (
        <>
          <BrowserSessionField data={data} update={update} />
          {!savedSessionRef(data) && <CredentialField data={data} update={update} />}
          <ModelProfileField data={data} update={update} capability="VISION" required={loginProfileRequired(data)} />
        </>
      )}
      {type === 'pageReady' && (
        <NodeField label={t('inspection.readiness.visibleText')}>
          <Input
            aria-label={t('inspection.readiness.visibleText')}
            value={safeText(data.readyText)}
            maxLength={500}
            onMouseDown={stopCanvasEvent}
            onChange={event => update({ readyText: event.target.value })}
          />
        </NodeField>
      )}
      <BrowserTimeoutField data={data} update={update} />
      {type === 'pageReady' && <ReadinessAdvancedFields data={data} update={update} />}
      {type === 'pageReady' && <BasicPageReadiness data={data} update={update} />}
      {type === 'openPage' && (
        <>
          <WorkflowReplayProfile data={data} update={update} steps={replaySteps} />
          <ExecutionDeadlineField data={data} update={update} />
          <VariableNodeFields data={data} update={update} />
          <ScheduleNodeFields data={data} update={update} />
        </>
      )}
    </>
  );
}

function ReadinessAdvancedFields({
  data,
  update
}: {
  data: Record<string, unknown>;
  update: (data: Record<string, unknown>) => void;
}) {
  const { t } = useTranslation();
  return (
    <details>
      <summary>{t('inspection.readiness.advanced')}</summary>
      {(['readySelector', 'readyRequestPath'] as const).map(key => (
        <NodeField key={key} label={t(`inspection.readiness.${key}`)}>
          <Input
            aria-label={t(`inspection.readiness.${key}`)}
            value={safeText(data[key])}
            maxLength={500}
            onMouseDown={stopCanvasEvent}
            onChange={event => update({ [key]: event.target.value })}
          />
        </NodeField>
      ))}
    </details>
  );
}

function BrowserTimeoutField({
  data,
  update
}: {
  data: Record<string, unknown>;
  update: (data: Record<string, unknown>) => void;
}) {
  const { t } = useTranslation();
  return (
    <NodeField label={t('inspection.nodeTimeout')} required>
      <Input
        aria-label={t('inspection.nodeTimeout')}
        type="number"
        min={1000}
        max={120000}
        step={1000}
        value={Number(data.timeoutMs) || 30000}
        onMouseDown={stopCanvasEvent}
        onChange={event => update({ timeoutMs: Number(event.target.value) })}
      />
    </NodeField>
  );
}

function ExecutionDeadlineField({
  data,
  update
}: {
  data: Record<string, unknown>;
  update: (data: Record<string, unknown>) => void;
}) {
  const { t } = useTranslation();
  return (
    <NodeField label={t('inspection.runTimeout')} required>
      <Input
        aria-label={t('inspection.runTimeout')}
        type="number"
        min={1000}
        max={3600000}
        step={1000}
        value={Number(data.runTimeoutMs ?? 30000)}
        onMouseDown={stopCanvasEvent}
        onChange={event => update({ runTimeoutMs: Number(event.target.value) })}
      />
    </NodeField>
  );
}

function WorkflowReplayProfile({
  data,
  update,
  steps
}: {
  data: Record<string, unknown>;
  update: (data: Record<string, unknown>) => void;
  steps?: { type: string; target: string; value?: string | undefined }[] | undefined;
}) {
  return (
    <ReplayProfileControl
      steps={steps}
      profile={safeText(data.replayProfile)}
      origin={safeText(data.targetUrl)}
      change={profile => update({ replayProfile: profile === 'strict' ? undefined : profile })}
    />
  );
}
