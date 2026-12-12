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
import { Alert, Button } from 'antd';
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import { useTranslation } from 'react-i18next';
import { BrowserDomainApprovals } from '@/features/browser-domain-policy';
import { EditorResourceReturn } from '@/shared/navigation/editor-resource-return';
import {
  OperationalPage,
  OperationalPageHeader,
  OperationalCommandBar,
  OperationalResultRegion
} from '@/shared/operational-page';
import { useBrowserOperator } from '../controller/use-browser-operator';
import { useBrowserSessions } from '../controller/use-browser-sessions';
import { BrowserSessionList } from '../components/browser-session-list';
import { BrowserSessionEditor } from '../components/browser-session-editor';
import { BrowserOperatorDialog } from '../components/browser-operator-dialog';
export function BrowserSessionsPage() {
  const { t } = useTranslation();
  const state = useBrowserSessions();
  const error = sessionError(state.error, state.query.isError);
  return (
    <OperationalPage>
      <EditorResourceReturn />
      <OperationalPageHeader
        title={t('sessions.title')}
        actions={
          <Button
            type="primary"
            icon={<PlusOutlined />}
            disabled={!state.query.data?.encryptionReady}
            onClick={() => state.setEditing(true)}
          >
            {t('sessions.create')}
          </Button>
        }
      />
      <OperationalCommandBar
        primary={<span>{t('sessions.summary')}</span>}
        secondary={
          <Button icon={<ReloadOutlined />} onClick={() => void state.query.refetch()}>
            {t('common.refresh')}
          </Button>
        }
      />
      {state.query.data?.encryptionReady === false && (
        <Alert type="warning" message={t('credentials.errors.CREDENTIAL_ENCRYPTION_UNAVAILABLE')} />
      )}
      {error && (
        <Alert
          type="error"
          showIcon
          message={t(`sessions.errors.${error}`, { defaultValue: t('sessions.errors.REQUEST_FAILED') })}
        />
      )}
      <OperationalResultRegion>
        <BrowserSessionList
          items={state.query.data?.sessions ?? []}
          loading={state.query.isPending}
          busy={state.busy}
          open={state.open}
          revoke={state.revoke}
        />
      </OperationalResultRegion>
      {state.editing && (
        <BrowserSessionEditor
          credentials={state.credentials.data?.items ?? []}
          error={error}
          busy={state.busy}
          save={state.save}
          close={() => state.setEditing(false)}
        />
      )}
      {state.operator && <BrowserOperatorPanel id={state.operator.id} close={state.close} />}
    </OperationalPage>
  );
}

type OperatorPanelProps = {
  id: string;
  close: () => void;
  title?: string;
  description?: string;
};
export function BrowserOperatorPanel(props: OperatorPanelProps) {
  return <OperatorAttemptPanel key={props.id} {...props} />;
}

function OperatorAttemptPanel({ id, close, ...presentation }: OperatorPanelProps) {
  const state = useBrowserOperator(id, close);
  return (
    <BrowserOperatorDialog
      state={state}
      {...presentation}
      approvals={<BrowserDomainApprovals active={!state.ended} sessionKey={`operator:${id}`} operatorId={id} />}
    />
  );
}

function sessionError(error: string | undefined, queryFailed: boolean) {
  return error ?? (queryFailed ? 'REQUEST_FAILED' : undefined);
}
