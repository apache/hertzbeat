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

import { Button, Space } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { buildMonitorDetailPath } from '@/shared/navigation/app-paths';
import { servicesExactWindow, type ServicesQuery } from '@/shared/navigation/services-path';
import { buildSignalDashboardPath } from '@/shared/navigation/signal-dashboard-paths';
import { formatShortLocalTimeRange } from '@/shared/time';
import { OverrideChoices, OverrideList, type OverrideControls } from '../components/integration-override-list';
import { useIntegrationAssets, useIntegrationNames } from '../controller/use-integration-overrides';
import { normalizationFailure } from '../controller/use-normalization-policy';
import type { IntegrationName } from '../model/otlp-normalization';
import styles from '../components/normalization-rules.module.css';

export function IntegrationOverridePanel({ query, ...controls }: OverrideControls & { query: ServicesQuery }) {
  const { t } = useTranslation();
  const window = servicesExactWindow(query);
  const params = window && new URLSearchParams({ start: String(window.from), end: String(window.to) });
  if (query.search) params?.set('search', query.search);
  if (query.environmentFilter) params?.set('environment', query.environmentFilter);
  return (
    <section aria-label={t('otlpNormalization.integrations.title')}>
      <OverrideChoices {...controls} />
      <p>
        {window
          ? formatShortLocalTimeRange(window.from, window.to, { date: true, timeZone: query.timeZone })
          : t('otlpNormalization.missingWindow')}
      </p>
      {params && <ObservedNames key={params.toString()} scope={params.toString()} {...controls} />}
    </section>
  );
}

function ObservedNames({ scope, ...controls }: OverrideControls & { scope: string }) {
  const { t } = useTranslation();
  const [page, setPage] = useState(0);
  const [name, review] = useState<IntegrationName>();
  const result = useIntegrationNames(scope, page);
  function navigate(next: number) {
    review(undefined);
    setPage(next);
  }
  if (result.isError) return <ReadFailure error={result.error} retry={() => void result.refetch()} />;
  if (!result.data) return <p role="status">{t('common.loading')}</p>;
  return (
    <>
      <OverrideList
        {...controls}
        result={result.data}
        review={({ baseService, overrideService }) => review({ baseService, overrideService })}
      />
      {(page > 0 || result.data.more) && (
        <Space>
          <Button disabled={page === 0} onClick={() => navigate(page - 1)}>
            {t('otlpNormalization.integrations.previous')}
          </Button>
          <Button disabled={!result.data.more} onClick={() => navigate(page + 1)}>
            {t('otlpNormalization.integrations.next')}
          </Button>
        </Space>
      )}
      {name && <RelatedAssets name={name} />}
    </>
  );
}

function ReadFailure({ error, retry }: { error: unknown; retry: () => void }) {
  const { t } = useTranslation();
  return (
    <p role="alert">
      {t('otlpNormalization.' + normalizationFailure(error))} <Button onClick={retry}>{t('common.retry')}</Button>
    </p>
  );
}

function RelatedAssets({ name }: { name: IntegrationName }) {
  const { t } = useTranslation();
  const assets = useIntegrationAssets(name);
  const section = useRef<HTMLElement>(null);
  useEffect(() => section.current?.focus(), [name]);
  const title = t('otlpNormalization.integrations.related', { alias: name.overrideService, base: name.baseService });
  return (
    <section ref={section} tabIndex={-1} aria-label={title} className={styles.section}>
      <h3>{title}</h3>
      {assets.isError ? (
        <ReadFailure error={assets.error} retry={() => void assets.refetch()} />
      ) : !assets.data ? (
        <p role="status">{t('common.loading')}</p>
      ) : (
        <>
          {assets.data.dashboards.length + assets.data.monitors.length === 0 && (
            <p>{t('otlpNormalization.integrations.noAssets')}</p>
          )}
          <ul>
            {assets.data.dashboards.map(board => (
              <li key={board.key}>
                <Link to={buildSignalDashboardPath(board.key)} target="_blank" rel="noreferrer">
                  {board.title}
                </Link>
                {' · '}
                {t('otlpNormalization.integrations.' + (board.spanFilter ? 'spanFilter' : 'scopedPanel'))}
              </li>
            ))}
            {assets.data.monitors.map(monitor => (
              <li key={monitor.id}>
                <Link to={buildMonitorDetailPath(monitor.id)} target="_blank" rel="noreferrer">
                  {monitor.name}
                </Link>
                {' · '}
                {t('otlpNormalization.integrations.boundMonitor')}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
