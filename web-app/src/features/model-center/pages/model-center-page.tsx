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

import { Alert, Button, Tabs } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AgentProviderContent } from '@/features/ai-workspace';
import { OperationalPage, OperationalPageHeader, OperationalResultRegion } from '@/shared/operational-page';
import { useModelCenterController } from '../controller/use-model-center-controller';
import { supportsProfileCapability } from '../model/model-center-view';
import { ModelProfileEditor } from './model-profile-editor';
import { ModelProfileList } from './model-profile-list';
export function ModelCenterPage() {
  const { t } = useTranslation();
  const [tab, setTab] = useState('providers');
  const controller = useModelCenterController();
  const { providers, profiles, verifications, busy, editor, edit, testing, test, testError } = controller;
  const reload = () =>
    void Promise.all([
      providers.actions.reload(),
      profiles.refetch(),
      verifications.refetch(),
      controller.families.refetch()
    ]);
  const createAction =
    providers.phase === 'ready' &&
    !providers.view?.providers.some(provider => supportsProfileCapability(provider, 'LANGUAGE'))
      ? { label: t('modelCenter.configureProvider'), run: () => setTab('providers') }
      : { label: t('modelCenter.create'), run: () => edit(null), disabled: providers.phase !== 'ready' };
  return (
    <OperationalPage>
      <OperationalPageHeader title={t('modelCenter.title')} />
      <OperationalResultRegion>
        {tab === 'profiles' && <ProfileReadError controller={controller} reload={reload} />}
        <Tabs
          activeKey={tab}
          onChange={setTab}
          items={[
            {
              key: 'providers',
              label: t('modelCenter.providers'),
              children: <AgentProviderContent controller={providers} />
            },
            {
              key: 'profiles',
              label: t('modelCenter.profiles'),
              children:
                profiles.isError && !profiles.data ? null : (
                  <ModelProfileList
                    profiles={profiles}
                    busy={busy}
                    edit={edit}
                    createAction={createAction}
                    reload={reload}
                    read={verifications}
                    testing={testing}
                    test={test}
                    testError={testError}
                  />
                )
            }
          ]}
        />
      </OperationalResultRegion>
      {editor !== undefined && <ModelProfileEditor key={editor?.revisionId ?? 'new'} controller={controller} />}
    </OperationalPage>
  );
}

function ProfileReadError({
  controller,
  reload
}: {
  controller: ReturnType<typeof useModelCenterController>;
  reload: () => void;
}) {
  const { t } = useTranslation();
  const { profiles, providers, verifications } = controller;
  if (!profiles.isError && !verifications.isError && providers.phase !== 'error') return null;
  return (
    <Alert
      type="error"
      message={t('modelCenter.failed')}
      action={<Button onClick={reload}>{t('common.retry')}</Button>}
    />
  );
}
