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

import { Button } from 'antd';
import { useTranslation } from 'react-i18next';
import type { ServiceTrendScope } from '../model/service-trend';
import type { ResourceView, ResourceSort } from '../model/dependency-trend';
import { sampleWindow } from '../navigation/sample-window';
import { SampleTraceLink } from './sample-trace-link';
import { TopologyMetricValue } from './topology-metric-value';
import styles from './service-map-dependency-table.module.css';

type Props = { scope: ServiceTrendScope; view: ResourceView; wide?: boolean };
type Row = NonNullable<ResourceView['data']>['rows'][number];
const compactColumns = ['requests', 'errors', 'latency'] as const;
const wideColumns = ['requests', 'errors', 'errorRate', 'p50', 'latency', 'p99'] as const;
const columnLabels = {
  requests: 'serviceMap.resourceMeasures.requests',
  errors: 'serviceMap.resourceMeasures.errors',
  errorRate: 'services.errorRate',
  latency: 'P95',
  p50: 'P50',
  p99: 'P99'
} as const;
export function ResourceResults({ scope, view, wide }: Props) {
  const { t } = useTranslation();
  const { data, failure } = view;
  const status = failure ? 'topology.evidence.' + failure : data ? 'serviceMap.noSamples' : 'topology.evidence.loading';
  return (
    <>
      {!failure && data?.rows.length ? (
        <ResourceTable scope={scope} view={view} rows={data.rows} wide={wide === true} />
      ) : (
        <p role="status">{t(status)}</p>
      )}
      {!failure && <ResourcePager view={view} wide={wide === true} />}
    </>
  );
}

function ResourceTable({ scope, view, rows, wide }: Props & { rows: Row[] }) {
  const { t } = useTranslation();
  const { sort, select } = view;
  const columns = wide ? wideColumns : compactColumns;
  return (
    <div className={styles.tableViewport}>
      <table className={`${styles.measurements} ${styles.resources}`} data-wide={wide === true}>
        <thead>
          <tr>
            <th scope="col">
              {t(view.groupBy === 'operation' ? 'serviceMap.callerOperation' : 'serviceMap.resource')}
            </th>
            {columns.map(key => (
              <th key={key} scope="col" aria-sort={sort === key ? 'descending' : 'none'}>
                <button type="button" onClick={() => select(key, 0)}>
                  {columnLabels[key].startsWith('P') ? columnLabels[key] : t(columnLabels[key])}
                  {sort === key && <span aria-hidden="true"> ↓</span>}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(row => (
            <tr key={JSON.stringify([row.operation, row.resource])}>
              <td>
                <ResourceName scope={scope} row={row} />
              </td>
              {columns.map(key => (
                <td key={key} data-error={(key === 'errors' || key === 'errorRate') && row.errors > 0}>
                  <ResourceValue row={row} field={key} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ResourceName({ row, scope }: { row: Row; scope: ServiceTrendScope }) {
  const { t } = useTranslation();
  return (
    <>
      <SampleTraceLink
        traceId={row.traceId}
        spanId={row.spanId}
        window={sampleWindow(scope.window, row.sampleTime)}
        timeZone={scope.zone}
      >
        {row.resource ?? row.operation ?? t('services.unknown')}
      </SampleTraceLink>
      {row.resource && row.operation && row.resource !== row.operation && <small>{row.operation}</small>}
    </>
  );
}

function ResourcePager({ view, wide }: Pick<Props, 'view' | 'wide'>) {
  const { t } = useTranslation();
  const { data, page, sort, select } = view;
  const pageable = page > 0 || data?.hasNext;
  const count = wide ? data?.total : null;
  if (!pageable && count == null) return null;
  return (
    <div className={styles.pager}>
      {count != null && <small>{t('serviceMap.resourceCount', { count })}</small>}
      {pageable && (
        <>
          <Button type="text" size="small" disabled={page === 0} onClick={() => select(sort, page - 1)}>
            {t('serviceMap.previousResources')}
          </Button>
          <span>{page + 1}</span>
          <Button type="text" size="small" disabled={!data?.hasNext} onClick={() => select(sort, page + 1)}>
            {t('serviceMap.nextResources')}
          </Button>
        </>
      )}
    </div>
  );
}
function ResourceValue({ field, row }: { field: ResourceSort; row: Row }) {
  if (field === 'requests' || field === 'errors') return <TopologyMetricValue kind="count" value={row[field]} />;
  if (field === 'errorRate') return <TopologyMetricValue kind="ratio" value={row.errors / row.requests} />;
  const values = { p50: row.latencyP50Ms, latency: row.latencyP95Ms, p99: row.latencyP99Ms };
  return <TopologyMetricValue kind="latency" value={values[field]} />;
}
