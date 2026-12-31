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

import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { OperationalPage, OperationalPageHeader, OperationalResultRegion } from '@/shared/operational-page';
import { archiveSearchPath, settingsPaths } from '@/shared/settings/settings-routes';
import { ArchiveResult } from './archive-result';
import { ArchiveSearchForm } from './archive-search-form';
import { ArchiveViewList } from './archive-view-list';
import { useLogArchivePolicy } from '../controller/use-log-archive-policy';

type Owner = { workspace: string; reader: string };
export function ArchiveSearchPage(owner: Owner) {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const id = params.get('view');
  return (
    <OperationalPage>
      <OperationalPageHeader
        title={t('archiveHistory.title')}
        actions={
          <>
            {id && <Link to={archiveSearchPath()}>{t('archiveHistory.back')}</Link>}
            <Link to={settingsPaths.logArchives}>{t('logArchives.title')}</Link>
          </>
        }
      />
      <OperationalResultRegion>
        {id ? (
          <ArchiveResult key={id} {...owner} id={id} />
        ) : (
          <ArchiveSearchHome
            key={JSON.stringify([params.get('start'), params.get('end')])}
            {...owner}
            start={params.get('start')}
            end={params.get('end')}
          />
        )}
      </OperationalResultRegion>
    </OperationalPage>
  );
}

function ArchiveSearchHome({ workspace, reader, start, end }: Owner & { start: string | null; end: string | null }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const policy = useLogArchivePolicy(workspace, reader);
  return (
    <>
      {policy.loadFailed && <p role="alert">{t('logArchives.loadFailed')}</p>}
      {!policy.data && policy.loading && <p>{t('common.loading')}</p>}
      {policy.data &&
        (policy.data.destination ? (
          <ArchiveSearchForm
            workspace={workspace}
            reader={reader}
            archives={policy.data.policy.rules.map(r => r.name)}
            start={start}
            end={end}
            onOpen={view => {
              void navigate(archiveSearchPath({ view: view.info.id }));
            }}
          />
        ) : (
          <p>{t('logArchives.unconfigured')}</p>
        ))}
      <ArchiveViewList workspace={workspace} reader={reader} />
    </>
  );
}
