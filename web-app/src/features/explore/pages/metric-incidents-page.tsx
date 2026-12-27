/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
import { useState } from 'react';
import { Button, Space } from 'antd';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import { incidentDirectoryPath, incidentDocumentPath } from '@/shared/navigation/incident-path';
import { quickGraphHash } from '@/shared/navigation/quick-graph';
import { OperationalPage, OperationalPageHeader, OperationalResultRegion } from '@/shared/operational-page';
import { formatShortLocalTimeRange } from '@/shared/time/format-local-time';
import { incidentKey } from '../model/metric-incident';
import {
  useIncidentWorkspace,
  useIncidentDirectory,
  useIncidentDocument,
  incidentFailure
} from '../controller/use-metric-incidents';
import { IncidentMetricView } from '../components/incident-metric-view';
import { buildExplorePath } from '../model/explore-url-model';
import { metricQueryCaption } from '../model/metric-query-caption';

export function MetricIncidentsPage() {
  const { t } = useTranslation();
  const workspace = useIncidentWorkspace();
  const [params] = useSearchParams();
  const id = params.get('id');
  if (!workspace) return <p role="alert">{t('common.permission.additionalRequiredTitle')}</p>;
  return (
    <OperationalPage key={workspace} mode="workspace">
      <OperationalPageHeader
        title={t('incident.directory')}
        actions={id && <Link to={incidentDirectoryPath}>{t('incident.directory')}</Link>}
      />
      <OperationalResultRegion>
        {id === null ? (
          <Directory workspace={workspace} />
        ) : incidentKey.safeParse(id).success ? (
          <SavedIncident workspace={workspace} id={id} />
        ) : (
          <p role="alert">{t('incident.missing')}</p>
        )}
      </OperationalResultRegion>
    </OperationalPage>
  );
}
function Directory({ workspace }: { workspace: string }) {
  const { t, i18n } = useTranslation();
  const [page, setPage] = useState(0);
  const directory = useIncidentDirectory(workspace, page);
  if (directory.isError) return <ReadError error={directory.error} retry={() => void directory.refetch()} />;
  if (!directory.data) return <p role="status">{t('common.loading')}</p>;
  const { items, hasNext } = directory.data;
  return (
    <>
      {!items.length && <p role="status">{t('incident.empty')}</p>}
      <ul>
        {items.map(row => (
          <li key={row.key}>
            <Space wrap>
              <Link to={incidentDocumentPath(row.key)}>{row.title}</Link>
              <span>{row.severity === 'UNKNOWN' ? t('incident.unknown') : row.severity}</span>
              <time dateTime={new Date(row.createdAt).toISOString()}>
                {new Date(row.createdAt).toLocaleString(i18n.language)}
              </time>
            </Space>
          </li>
        ))}
      </ul>
      {(page > 0 || hasNext) && (
        <Space>
          <Button disabled={!page} onClick={() => setPage(page - 1)}>
            {t('common.previousPage')}
          </Button>
          <Button disabled={!hasNext} onClick={() => setPage(page + 1)}>
            {t('common.nextPage')}
          </Button>
        </Space>
      )}
    </>
  );
}
function SavedIncident({ workspace, id }: { workspace: string; id: string }) {
  const { t, i18n } = useTranslation();
  const result = useIncidentDocument(workspace, id);
  if (result.isError) return <ReadError error={result.error} retry={() => void result.refetch()} />;
  if (!result.data) return <p role="status">{t('common.loading')}</p>;
  const { title, severity, creator, createdAt, signal, query, data, series } = result.data;
  const { start, end, timeZone } = query;
  const source = buildExplorePath(query) + (signal.quickTitle === null ? '' : quickGraphHash(signal.quickTitle));
  return (
    <article>
      <h2>{title}</h2>
      <p>
        {severity === 'UNKNOWN' ? t('incident.unknown') : severity} · {creator} ·{' '}
        <time dateTime={new Date(createdAt).toISOString()}>{new Date(createdAt).toLocaleString(i18n.language)}</time>
      </p>
      <h3>{t('incident.firstSignal')}</h3>
      <p>
        {metricQueryCaption(query, data.composition?.plan, data.query)}
        <br />
        {formatShortLocalTimeRange(start, end, { date: true, locale: i18n.language, timeZone })} · {timeZone}
      </p>
      <Link to={source}>{t('incident.openGraph')}</Link>
      <IncidentMetricView query={query} data={data} allSeries={series} />
    </article>
  );
}
function ReadError({ error, retry }: { error: unknown; retry: () => void }) {
  const { t } = useTranslation();
  return (
    <p role="alert">
      {t(incidentFailure(error))} <Button onClick={retry}>{t('common.retry')}</Button>
    </p>
  );
}
