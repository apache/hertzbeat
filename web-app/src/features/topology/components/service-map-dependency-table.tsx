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

import { topologyNodeLabel } from '../model/topology-map-display';
import { useTranslation } from 'react-i18next';
import type { ExactTimeWindow } from '@/shared/query-context';
import type { TopologyFailure } from '../model/topology-model';
import type { DependencyBucket, DependencyTableProps } from '../model/dependency-trend';
import { MapNavigationLink } from './map-navigation-link';
import { TopologyMetricValue } from './topology-metric-value';
import styles from './service-map-dependency-table.module.css';

type Measure = 'requests' | 'errors';
type Series = ReadonlyMap<string, DependencyBucket[]>;
type Props = DependencyTableProps & {
  series?: Series;
  pending?: boolean;
  failure?: TopologyFailure['kind'] | undefined;
};

export function ServiceMapDependencyTable({ rows, link, query, series, pending, failure, partial }: Props) {
  const { t, i18n } = useTranslation();
  if (!rows.length) return <p>{t(partial || query.after ? 'topology.evidence.empty' : 'serviceMap.noCalls')}</p>;
  const clock = new Intl.DateTimeFormat(i18n.language, {
    timeZone: query.timeZone,
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
  const max = { requests: 1, errors: 1 };
  for (const buckets of series?.values() ?? []) {
    for (const b of buckets) {
      max.requests = Math.max(max.requests, b.requests);
      max.errors = Math.max(max.errors, b.errors);
    }
  }
  return (
    <>
      <table className={styles.relations} aria-busy={pending}>
        <thead>
          <tr>
            <th>{t('services.service')}</th>
            <th>{t('services.requests')}</th>
            <th>{t('services.errorRequests')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ edge, counterpart, externalTarget }) => {
            const name = counterpart ? topologyNodeLabel(counterpart) : (externalTarget ?? t('services.unknown'));
            const buckets = series?.get(edge.id);
            return (
              <tr key={edge.id}>
                <td>
                  <MapNavigationLink to={link(edge)}>{name}</MapNavigationLink>
                </td>
                {(['requests', 'errors'] as const).map(measure => (
                  <TrendCell
                    key={measure}
                    measure={measure}
                    count={measure === 'requests' ? edge.redMetrics.requestCount : edge.redMetrics.errorCount}
                    showTrend={!!series}
                    buckets={buckets}
                    max={max[measure]}
                    clock={clock}
                    window={query.window}
                    name={name}
                  />
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
      {failure && <small role="status">{t('topology.evidence.' + failure)}</small>}
    </>
  );
}

function TrendCell({
  measure,
  count,
  showTrend,
  buckets,
  max,
  clock,
  window,
  name
}: {
  measure: Measure;
  count: number | null;
  showTrend: boolean;
  buckets: DependencyBucket[] | undefined;
  max: number;
  clock: Intl.DateTimeFormat;
  window: ExactTimeWindow | undefined;
  name: string;
}) {
  const { t } = useTranslation();
  return (
    <td data-error={measure === 'errors' && Boolean(count)}>
      <TopologyMetricValue kind="count" value={count} />
      {showTrend && (
        <div className={styles.rowTrend}>
          {buckets?.length && window ? (
            <RowBars
              buckets={buckets}
              measure={measure}
              max={max}
              clock={clock}
              window={window}
              title={name + ' · ' + t(measure === 'requests' ? 'services.requests' : 'services.errorRequests')}
            />
          ) : (
            buckets && <span aria-label={t('serviceMap.noSamples')}>—</span>
          )}
        </div>
      )}
    </td>
  );
}

function RowBars({
  buckets,
  measure,
  max,
  clock,
  window,
  title
}: {
  buckets: DependencyBucket[];
  measure: Measure;
  max: number;
  clock: Intl.DateTimeFormat;
  window: ExactTimeWindow;
  title: string;
}) {
  const span = window.to - window.from;
  const step = Math.max(1, Math.ceil(span / 24));
  const width = 80 / (Math.floor(span / step) + 1);
  return (
    <svg viewBox="0 0 80 13" preserveAspectRatio="none" role="img" aria-label={title} data-measure={measure}>
      {buckets.map(bucket => {
        const value = bucket[measure];
        const height = Math.max(1, (value / max) * 12);
        return (
          <rect
            key={bucket.start}
            x={((bucket.start - window.from) / step) * width}
            y={13 - height}
            width={Math.max(1, width - 0.5)}
            height={height}
            data-zero={value === 0}
          >
            <title>{clock.format(bucket.start) + ' · ' + value}</title>
          </rect>
        );
      })}
    </svg>
  );
}
