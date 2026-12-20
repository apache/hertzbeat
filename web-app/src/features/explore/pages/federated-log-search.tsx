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

import { Button, Drawer } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLogAdministratorIdentity } from '../controller/use-log-preference-scope';
import type { ExactTimeWindow } from '@/shared/query-context';
import type { LogExploreQuery } from '../model/explore-query';
import type { ExternalLogQuery } from '../model/federated-log';
import { useFederatedLogSearch } from '../controller/use-federated-log-search';
import { FederatedLogRecords } from '../components/federated-log-records';
import { FederatedLogSearchFields } from '../components/federated-log-search';
import styles from '../components/federated-log-search.module.css';

type Bounds = { start: number; end: number };

export function FederatedLogSearch({
  query,
  applied
}: {
  query: LogExploreQuery;
  applied: ExactTimeWindow | undefined;
}) {
  const start = query.start ?? applied?.from;
  const end = query.end ?? applied?.to;
  const [window, setWindow] = useState<Bounds>();
  const identity = useLogAdministratorIdentity();
  const { t } = useTranslation();
  if (!identity || start == null || end == null) return null;
  return (
    <>
      <Button onClick={() => setWindow({ start, end })}>{t('logFederation.title')}</Button>
      {window && (
        <Drawer title={t('logFederation.title')} open onClose={() => setWindow(undefined)} size="large">
          <SearchForm key={identity} bounds={window} identity={identity} />
        </Drawer>
      )}
    </>
  );
}

function SearchForm({ bounds, identity }: { bounds: Bounds; identity: string }) {
  const { t } = useTranslation();
  const [request, setRequest] = useState<ExternalLogQuery>();
  const { sources, result, errorCode } = useFederatedLogSearch(identity, request);
  const busy = result.isFetching;
  return (
    <div className={styles.search}>
      <p>
        {t('logFederation.window', {
          from: new Date(bounds.start).toISOString(),
          to: new Date(bounds.end).toISOString()
        })}
      </p>
      {sources.isError ? (
        <div role="alert">
          {t('logFederation.loadError')}{' '}
          <Button size="small" onClick={() => void sources.refetch()}>
            {t('common.retry')}
          </Button>
        </div>
      ) : sources.isPending ? (
        <p role="status">{t('common.loading')}</p>
      ) : sources.data.length === 0 ? (
        <p role="status">{t('logFederation.noSources')}</p>
      ) : (
        <FederatedLogSearchFields
          sources={sources.data}
          busy={busy}
          reset={() => setRequest(undefined)}
          submit={filters => {
            if (request) void result.refetch();
            else setRequest({ ...bounds, ...filters });
          }}
        />
      )}
      {request && !busy && result.isError && <p role="alert">{issueText(t, errorCode)}</p>}
      {request && !busy && result.isSuccess && <FederatedLogRecords result={result.data} t={t} />}
    </div>
  );
}

function issueText(t: ReturnType<typeof useTranslation>['t'], message: string) {
  const match = /^(source_unavailable|source_denied|source_malformed|source_limit):([\w.-]+)$/.exec(message);
  if (match) return t('logFederation.' + match[1], { source: match[2] });
  return t('logFederation.queryError');
}
