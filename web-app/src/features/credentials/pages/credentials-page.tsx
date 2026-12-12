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
import { EditorResourceReturn } from '@/shared/navigation/editor-resource-return';
import { useState } from 'react';
import { Alert, Button, Input } from 'antd';
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import { useTranslation } from 'react-i18next';
import {
  OperationalPage,
  OperationalPageHeader,
  OperationalCommandBar,
  OperationalResultRegion
} from '@/shared/operational-page';
import { useCredentials, useCredentialRevision } from '../controller/use-credentials';
import { useCredentialTargets } from '../controller/use-credential-targets';
import { CredentialEditor } from '../components/credential-editor';
import { CredentialTargetsDialog } from '../components/credential-targets-dialog';
import type { Credential } from '../model/credential-contract';
import { CredentialList } from '../components/credential-list';

export function CredentialsPage() {
  const { t } = useTranslation();
  const state = useCredentials();
  const [search, setSearch] = useState('');
  const [targets, setTargets] = useState<Credential>();
  return (
    <OperationalPage>
      <EditorResourceReturn />
      <OperationalPageHeader
        title={t('credentials.title')}
        actions={
          <Button
            type="primary"
            icon={<PlusOutlined />}
            disabled={!state.query.data?.encryptionReady}
            onClick={() => state.edit(null)}
          >
            {t('credentials.create')}
          </Button>
        }
      />
      <OperationalCommandBar
        primary={
          <Input.Search
            aria-label={t('credentials.search')}
            placeholder={t('credentials.search')}
            allowClear
            value={search}
            onChange={e => setSearch(e.target.value)}
            style={{ width: 320 }}
          />
        }
        secondary={
          <Button icon={<ReloadOutlined />} onClick={() => void state.query.refetch()}>
            {t('common.refresh')}
          </Button>
        }
      />
      <CredentialFeedback
        unavailable={state.query.data?.encryptionReady === false}
        error={state.error ?? (state.query.isError ? 'REQUEST_FAILED' : undefined)}
      />
      <OperationalResultRegion>
        <CredentialList
          items={state.query.data?.items ?? []}
          loading={state.query.isPending}
          search={search}
          busy={state.busy}
          canEdit={state.query.data?.encryptionReady ?? false}
          edit={state.edit}
          revoke={state.revoke}
          targets={setTargets}
        />
      </OperationalResultRegion>
      <CredentialDialog state={state} />
      {targets && <TargetDialog value={targets} close={() => setTargets(undefined)} />}
    </OperationalPage>
  );
}

function CredentialFeedback({ unavailable, error }: { unavailable: boolean; error: string | undefined }) {
  const { t } = useTranslation();
  return (
    <>
      {unavailable && (
        <Alert type="warning" showIcon message={t('credentials.errors.CREDENTIAL_ENCRYPTION_UNAVAILABLE')} />
      )}
      {error && (
        <Alert
          type="error"
          showIcon
          message={t(`credentials.errors.${error}`, { defaultValue: t('credentials.errors.REQUEST_FAILED') })}
        />
      )}
    </>
  );
}

function CredentialDialog({ state }: { state: ReturnType<typeof useCredentials> }) {
  return (
    <>
      {state.editor !== undefined && (
        <CredentialEditor
          key={state.editor?.id ?? 'new'}
          value={state.editor}
          busy={state.busy}
          error={state.error}
          save={state.save}
          close={() => state.edit(undefined)}
        />
      )}
    </>
  );
}

function TargetDialog({ value, close }: { value: Credential; close: () => void }) {
  const query = useCredentialRevision(value.reference);
  const state = useCredentialTargets();
  return <CredentialTargetsDialog value={query.data ?? value} close={close} {...state} />;
}
