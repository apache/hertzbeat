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

import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { SignalResultTable } from '@/platform/perses';
import { groupLogPatterns } from '../model/explore-log-patterns';
import { patternDimensionLabel, defaultPatternSettings } from '../model/log-pattern-fields';
import { buildExplorePath } from '../model/explore-url-model';
import type { TFunction } from 'i18next';
import { Button } from 'antd';
import type { ExactTimeWindow } from '@/shared/query-context';
import { useLogPatternSample } from '../controller/use-log-pattern-sample';
import type { LogExploreQuery } from '../model/explore-query';
import { LogGroupToolbar } from '../components/log-group-toolbar';
import { ExploreLogPatterns } from '../components/explore-log-patterns';
import styles from '../components/explore-log-transactions.module.css';

export function ExploreLogPatternWorkspace({
  query,
  window,
  revision,
  t
}: {
  query: LogExploreQuery;
  window: ExactTimeWindow;
  revision: number;
  t: TFunction;
}) {
  const { path, load } = useLogPatternSample(query, window, revision, 'patterns');
  if (load.isPending || load.isFetching) return <PatternStatus message={t('explore.logPatterns.loading')} />;
  if (load.isError)
    return <PatternStatus message={t('explore.logPatterns.error')} retry={() => void load.refetch()} t={t} />;
  return (
    <ExploreLogPatterns
      key={`${path}:${revision}:${load.dataUpdatedAt}`}
      rows={load.data.content}
      total={load.data.totalElements}
      timeZone={query.timeZone}
      t={t}
    />
  );
}

function PatternStatus({ message, retry, t }: { message: string; retry?: () => void; t?: TFunction }) {
  return (
    <>
      <LogGroupToolbar />
      <section className={styles.status} role="status">
        <p>{message}</p>
        {retry && t && <Button onClick={retry}>{t('common.retry')}</Button>}
      </section>
    </>
  );
}

export function ServiceLogPatternSummary({
  query,
  window,
  revision = 0
}: {
  query: LogExploreQuery;
  window: ExactTimeWindow;
  revision?: number;
}) {
  const { t } = useTranslation();
  const { load } = useLogPatternSample(query, window, revision, 'patterns');
  return (
    <div className={styles.patternResults}>
      {load.isPending || load.isFetching ? (
        <p role="status">{t('explore.logPatterns.loading')}</p>
      ) : load.isError ? (
        <div role="alert">
          {t('explore.logPatterns.error')}
          <Button type="link" onClick={() => void load.refetch()}>
            {t('common.retry')}
          </Button>
        </div>
      ) : (
        <ServicePatternSample {...groupLogPatterns(load.data.content, load.data.totalElements)} t={t} />
      )}
      <Link to={buildExplorePath(query)}>{t('entity.signals.openExplore')}</Link>
    </div>
  );
}

function ServicePatternSample({
  groups,
  total,
  sampled,
  excluded,
  t
}: ReturnType<typeof groupLogPatterns> & { t: TFunction }) {
  const severity = defaultPatternSettings.groupBy.indexOf('severity');
  const preview = groups.slice(0, 4);
  const summary = groups.length > preview.length ? 'explore.logPatterns.servicePreview' : 'explore.logPatterns.summary';
  return (
    <>
      <p>{t(summary, { count: groups.length, shown: preview.length, total, sampled })}</p>
      {excluded > 0 && <p>{t('explore.logPatterns.excluded', { count: excluded })}</p>}
      {groups.length ? (
        <div className={styles.scroll}>
          <SignalResultTable
            aria-label={t('explore.logPatterns.title')}
            editable={false}
            columns={[
              { id: 'pattern', label: t('explore.logPatterns.pattern') },
              { id: 'severity', label: t('explore.logPatterns.severity') },
              { id: 'count', label: t('explore.logPatterns.count'), numeric: true }
            ]}
          >
            <tbody>
              {preview.map(group => (
                <SignalResultTable.Row key={group.key}>
                  <td>{group.template}</td>
                  <td>{patternDimensionLabel(group.dimensions[severity] ?? null)}</td>
                  <td data-log-stat="true">{group.rows.length.toLocaleString()}</td>
                </SignalResultTable.Row>
              ))}
            </tbody>
          </SignalResultTable>
        </div>
      ) : (
        <p role="status">{t('explore.logPatterns.empty')}</p>
      )}
    </>
  );
}
