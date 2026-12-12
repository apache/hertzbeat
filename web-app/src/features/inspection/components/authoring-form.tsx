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
import { Alert, Button, Input, Select, Space } from 'antd';
import { useTranslation } from 'react-i18next';
import { authoringNodeLabel, type AuthoringDraft, type AuthoringProposal } from '../model/authoring';
import { AuthoringChanges } from './authoring-changes';
type Selection = { options: { value: string; label: string }[]; loading: boolean; failed: boolean };
type FormState = {
  busy: boolean;
  error: string;
  model: string;
  vision: string;
  scope: string;
  instruction: string;
  preview: { base: AuthoringDraft; proposal: AuthoringProposal } | undefined;
  setModel: (value: string) => void;
  setVision: (value: string) => void;
  setScope: (value: string) => void;
  setInstruction: (value: string) => void;
};
type Props = {
  state: FormState;
  draft: AuthoringDraft;
  configure: () => void;
  language: Selection;
  vision: Selection;
};
export function AuthoringForm({ state, draft, configure, language, vision }: Props) {
  const { t } = useTranslation();
  const locked = state.busy || Boolean(state.preview);
  return (
    <Space direction="vertical" style={{ width: '100%' }}>
      {state.error && <Alert type="error" message={t(state.error)} />}
      {(language.failed || vision.failed) && <Alert type="error" message={t('modelCenter.failed')} />}
      <label htmlFor="inspection-authoring-request">{t('inspection.authoring.request')}</label>
      <Input.TextArea
        id="inspection-authoring-request"
        autoFocus
        aria-label={t('inspection.authoring.request')}
        placeholder={t('inspection.authoring.request')}
        value={state.instruction}
        maxLength={4000}
        rows={6}
        disabled={locked}
        onChange={event => state.setInstruction(event.target.value)}
      />
      <AuthoringScope state={state} draft={draft} locked={locked} />
      <AuthoringSettings state={state} configure={configure} language={language} vision={vision} />
      {state.preview && <AuthoringChanges {...state.preview} />}
    </Space>
  );
}
function AuthoringModels({ state, configure, language, vision }: Omit<Props, 'draft'>) {
  const { t } = useTranslation();
  const locked = state.busy || Boolean(state.preview);
  return (
    <>
      <label>{t('inspection.authoring.languageModel')}</label>
      <Select
        style={{ width: '100%' }}
        aria-label={t('inspection.authoring.languageModel')}
        value={state.model || null}
        options={language.options}
        loading={language.loading}
        disabled={locked}
        onChange={state.setModel}
      />
      <label>{t('inspection.authoring.visionModel')}</label>
      <Select
        style={{ width: '100%' }}
        aria-label={t('inspection.authoring.visionModel')}
        value={state.vision || undefined}
        options={vision.options}
        loading={vision.loading}
        disabled={locked}
        onChange={value => state.setVision(value ?? '')}
        allowClear
      />
      <Button type="link" onClick={configure} disabled={state.busy}>
        {t('modelCenter.title')}
      </Button>
    </>
  );
}

function AuthoringScope({ state, draft, locked }: Pick<Props, 'state' | 'draft'> & { locked: boolean }) {
  const { t } = useTranslation();
  return (
    <>
      <label>{t('inspection.authoring.scope')}</label>
      <Select
        style={{ width: '100%' }}
        aria-label={t('inspection.authoring.scope')}
        value={state.scope}
        disabled={locked}
        onChange={state.setScope}
        options={[
          { value: '', label: t('inspection.authoring.wholeFlow') },
          ...draft.canvas.nodes.map(node => ({
            value: node.id,
            label: authoringNodeLabel(node, t)
          }))
        ]}
      />
    </>
  );
}

function AuthoringSettings({ state, configure, language, vision }: Omit<Props, 'draft'>) {
  const { t } = useTranslation();
  return (
    <details className="inspection-flow__request-settings">
      <summary>
        {t('inspection.workspace.models')} ·{' '}
        {language.options.find(option => option.value === state.model)?.label ?? t('inspection.authoring.selectModel')}
      </summary>
      <AuthoringModels state={state} configure={configure} language={language} vision={vision} />
    </details>
  );
}
