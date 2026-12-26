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

import type { PropsWithChildren } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { ServicesQuery } from '@/shared/navigation/services-path';
import type { FrontendSample, ServiceFrontendImpact } from '../model/service-frontend-impact';
import { buildResourceSamplePath } from '../model/services-navigation';
import { FrontendActivityTable, FrontendAffectedIdentities, FrontendImpactMetrics } from './frontend-impact-metrics';
import styles from './frontend-activity.module.css';

type Props = { data: ServiceFrontendImpact; query: ServicesQuery };
const prefix = 'services.frontendActivity.';

function SampleLink({
  query,
  sample,
  name,
  children
}: PropsWithChildren<{
  query: ServicesQuery;
  sample: FrontendSample;
  name?: string;
}>) {
  const { t } = useTranslation();
  const path = buildResourceSamplePath(query, {
    traceId: sample.traceId,
    spanId: sample.spanId,
    sampleTime: sample.seenAt
  });
  return path ? (
    <Link to={path} aria-label={name ? t(prefix + 'sampleFor', { name }) : undefined}>
      {children}
    </Link>
  ) : (
    children
  );
}

export function FrontendImpactResults({ data, query }: Props) {
  const { t } = useTranslation();
  return (
    <>
      <p className={styles.coverage}>
        {t(prefix + 'linkage', { linked: data.linkedBackendRequests, total: data.backendRequests })}
      </p>
      {data.status !== 'OBSERVED' && <p role="status">{t(prefix + 'states.' + data.status)}</p>}
      {(data.status === 'OBSERVED' || data.previous?.status === 'OBSERVED') && <FrontendImpactMetrics data={data} />}
      {data.status === 'OBSERVED' && (
        <>
          <p className={styles.coverage}>
            {t(prefix + 'measureCoverage', {
              total: data.browserRequests,
              classified: data.classifiedRequests,
              timed: data.latencySamples
            })}
          </p>
          <p className={styles.coverage}>
            {t(prefix + 'journeyCoverage', {
              known: data.conversion.successes + data.conversion.failures,
              total: data.conversion.attempts,
              journeys: data.conversion.measuredJourneys
            })}
          </p>
          <FrontendAffectedIdentities data={data} />
          <FrontendImpactGroups data={data} query={query} />
          {data.sample && (
            <SampleLink query={query} sample={data.sample}>
              {t(prefix + 'sample')}
            </SampleLink>
          )}
        </>
      )}
    </>
  );
}

function FrontendImpactGroups({ data, query }: Props) {
  const { t } = useTranslation();
  return (
    <>
      <p className={styles.coverage}>
        {t(prefix + 'groupCoverage', {
          pages: data.pageIdentifiedRequests,
          actions: data.actionLinkedRequests,
          total: data.browserRequests
        })}
      </p>
      <GroupTable
        title="pages"
        headings={['view', 'requests', 'affectedRequests']}
        query={query}
        total={data.totalPages}
        rows={data.pages.map(row => ({
          name: row.path,
          values: [row.requests, row.affectedRequests],
          sample: row.sample
        }))}
      />
      <GroupTable
        title="actions"
        headings={['operation', 'attempts', 'affected', 'successes', 'failures', 'unknown']}
        query={query}
        total={data.totalActions}
        rows={data.actions.map(row => ({
          name: row.name,
          values: [row.attempts, row.affectedAttempts, row.successes, row.failures, row.unknownOutcomes],
          sample: row.sample
        }))}
      />
    </>
  );
}

function GroupTable({
  title,
  headings,
  query,
  rows,
  total
}: {
  title: string;
  headings: string[];
  query: ServicesQuery;
  total: number;
  rows: Array<{ name: string; values: number[]; sample: FrontendSample | null }>;
}) {
  const { t, i18n } = useTranslation();
  const number = new Intl.NumberFormat(i18n.language);
  if (!rows.length) return null;
  return (
    <>
      <FrontendActivityTable caption={t(prefix + title)}>
        <thead>
          <tr>
            {headings.map(key => (
              <th key={key} scope="col">
                {t(prefix + key)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(row => (
            <tr key={row.name}>
              <th className={styles.dimension} scope="row">
                {row.sample ? (
                  <SampleLink query={query} sample={row.sample} name={row.name}>
                    {row.name}
                  </SampleLink>
                ) : (
                  row.name
                )}
              </th>
              {row.values.map((value, i) => (
                <td key={headings[i + 1]}>{number.format(value)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </FrontendActivityTable>
      {rows.length < total && <p>{t('services.insights.shown', { shown: rows.length, total })}</p>}
    </>
  );
}
