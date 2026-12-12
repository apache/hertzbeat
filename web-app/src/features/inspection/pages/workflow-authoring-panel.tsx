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
import { Button } from 'antd';
import { CloseOutlined } from '@ant-design/icons';
import { AuthoringForm } from '../components/authoring-form';
import { useTranslation } from 'react-i18next';
import { useModelProfileSelection } from '@/features/model-center/selection';
import type { useWorkflowAuthoring } from '../controller/use-workflow-authoring';
import type { AuthoringDraft } from '../model/authoring';
type Props = {
  authoring: ReturnType<typeof useWorkflowAuthoring>;
  draft: AuthoringDraft;
  configure: () => void;
};
export function WorkflowAuthoringPanel({ authoring: state, draft, configure }: Props) {
  const { t } = useTranslation();
  const language = useModelProfileSelection('LANGUAGE', state.open);
  const vision = useModelProfileSelection('VISION', state.open);
  if (!state.open) return null;
  return (
    <aside className="inspection-flow__request" aria-label={t('inspection.authoring.title')}>
      <header>
        <strong>{t('inspection.workspace.request')}</strong>
        <Button
          type="text"
          icon={<CloseOutlined />}
          aria-label={t('inspection.workspace.closePanel')}
          onClick={state.close}
        />
      </header>
      <div className="inspection-flow__request-body">
        <AuthoringForm state={state} draft={draft} configure={configure} language={language} vision={vision} />
      </div>
      <footer>
        <Button key="cancel" type="text" onClick={state.close}>
          {t('inspection.authoring.discard')}
        </Button>
        {state.preview ? (
          <Button key="apply" type="primary" disabled={state.busy} onClick={state.apply}>
            {t('inspection.authoring.applyChanges')}
          </Button>
        ) : (
          <Button
            key="generate"
            type="primary"
            disabled={state.busy || !state.model || !state.instruction.trim()}
            loading={state.busy}
            onClick={() => void state.generate()}
          >
            {t('inspection.authoring.preview')}
          </Button>
        )}
      </footer>
    </aside>
  );
}
