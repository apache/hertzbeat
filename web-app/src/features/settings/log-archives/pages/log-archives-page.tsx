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

import { Button } from 'antd';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import { archiveSearchPath } from '@/shared/settings/settings-routes';
import {
  OperationalPage,
  OperationalPageHeader,
  OperationalResultRegion,
  OperationalStatePanel
} from '@/shared/operational-page';
import { ArchiveDeliveries } from '../components/archive-deliveries';
import { ArchiveRuleEditor } from '../components/archive-rule-editor';
import { useArchiveOwner, useLogArchivePolicy } from '../controller/use-log-archive-policy';
import { ArchiveSearchPage } from './archive-search-page';

export function LogArchivesPage() {
  const owner = useArchiveOwner();
  const { t } = useTranslation();
  const [params] = useSearchParams();
  if (!owner) return <OperationalStatePanel kind="permission" title={t('common.permission.roleRequiredTitle')} />;
  if (params.get('tab') === 'search') {
    return <ArchiveSearchPage key={JSON.stringify([owner.workspace, owner.reader])} {...owner} />;
  }
  return <ArchiveWorkspace key={JSON.stringify([owner.workspace, owner.reader])} {...owner} />;
}

function ArchiveWorkspace({ workspace, reader }: { workspace: string; reader: string }) {
  const { t } = useTranslation();
  const model = useLogArchivePolicy(workspace, reader);
  const { data, base } = model;
  const actions = (
    <>
      {!base && <Link to={archiveSearchPath()}>{t('archiveHistory.title')}</Link>}
      <Button onClick={model.refresh} loading={model.loading} disabled={model.saving}>
        {t('common.refresh')}
      </Button>
      {data && !base && (
        <Button type="primary" onClick={model.edit} disabled={!data.destination && !data.policy.rules.length}>
          {t('common.edit')}
        </Button>
      )}
    </>
  );
  return (
    <OperationalPage>
      <OperationalPageHeader title={t('logArchives.title')} actions={actions} />
      <OperationalResultRegion>
        {model.loadFailed && <p role="alert">{t('logArchives.loadFailed')}</p>}
        {!data && !model.loadFailed && <OperationalStatePanel kind="loading" title={t('common.loading')} />}
        {data && (
          <>
            <p>
              {data.workspace} · {data.destination ? <code>{data.destination}</code> : t('logArchives.unconfigured')}
            </p>
            {model.error && <p role="alert">{t(model.error)}</p>}
            {base ? (
              <ArchiveRuleEditor
                rules={base.rules}
                configured={Boolean(data.destination)}
                saving={model.saving}
                stale={model.stale}
                cancel={model.cancel}
                save={model.save}
              />
            ) : (
              <ArchiveDeliveries policy={data.policy} />
            )}
          </>
        )}
      </OperationalResultRegion>
    </OperationalPage>
  );
}
