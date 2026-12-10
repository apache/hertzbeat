/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
import { Alert, Button, Input } from 'antd';
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  OperationalPage,
  OperationalPageHeader,
  OperationalCommandBar,
  OperationalResultRegion
} from '@/shared/operational-page';
import { useSharedVariables } from '../controller/use-shared-variables';
import { SharedVariableEditor } from '../components/shared-variable-editor';
import { SharedVariableList } from '../components/shared-variable-list';
export function SharedVariablesPage() {
  const { t } = useTranslation();
  const state = useSharedVariables();
  const [search, setSearch] = useState('');
  const conflict = state.error === 'SHARED_VARIABLE_CONFLICT';
  return (
    <OperationalPage>
      <OperationalPageHeader
        title={t('sharedVariables.title')}
        actions={
          <Button type="primary" icon={<PlusOutlined />} onClick={() => state.open(null)}>
            {t('sharedVariables.create')}
          </Button>
        }
      />
      <OperationalCommandBar
        primary={
          <Input.Search
            aria-label={t('sharedVariables.search')}
            placeholder={t('sharedVariables.search')}
            value={search}
            onChange={e => setSearch(e.target.value)}
            allowClear
          />
        }
        secondary={
          <Button icon={<ReloadOutlined />} onClick={() => void state.query.refetch()}>
            {t('common.refresh')}
          </Button>
        }
      />
      <p>{t('sharedVariables.publicOnly')}</p>
      {state.query.isError && <Alert type="error" message={t('sharedVariables.errors.REQUEST_FAILED')} />}
      <OperationalResultRegion>
        <SharedVariableList
          items={state.query.data ?? []}
          loading={state.query.isPending}
          edit={state.open}
          search={search}
        />
      </OperationalResultRegion>
      {state.editor !== undefined && (
        <SharedVariableEditor
          key={state.editor?.reference ?? 'new'}
          value={state.editor}
          error={conflict && state.query.isError ? 'REQUEST_FAILED' : state.error}
          busy={state.busy || (conflict && state.query.isFetching)}
          reload={conflict ? state.reloadEditor : undefined}
          close={() => state.open(undefined)}
          save={state.save}
        />
      )}
    </OperationalPage>
  );
}
