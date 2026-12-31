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

import { useMetricCatalogUsage } from '../controller/use-metric-catalog-usage';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { MetricUsageKind } from '../model/metric-catalog-usage';

export function MetricInventoryUsage({ metric }: { metric: string }) {
  const { t } = useTranslation();
  const [kind, setKind] = useState<MetricUsageKind>('dashboards');
  const { page, denied, items, incomplete, empty, retry } = useMetricCatalogUsage(metric, kind);
  return (
    <section>
      <select
        aria-label={t('explore.metricUsage.assetType')}
        value={kind}
        onChange={e => setKind(e.target.value as MetricUsageKind)}
      >
        <option value="dashboards">{t('explore.metricUsage.dashboards')}</option>
        <option value="alerts">{t('explore.metricUsage.alerts')}</option>
      </select>
      {kind === 'alerts' && <p>{t('explore.metricUsage.alertScope')}</p>}
      {page.isLoading && <p role="status">{t('common.loading')}</p>}
      {items.map(item => (
        <div key={item.key}>
          <Link to={item.href}>{item.title}</Link>
          {item.locations.map(path => (
            <MetricDefinitionLocation key={path} path={path} />
          ))}
        </div>
      ))}
      {incomplete && <p>{t('explore.metricUsage.partial')}</p>}
      {empty && <p>{t('explore.metricUsage.empty')}</p>}
      {page.isError && (
        <p role="alert">{denied ? t('common.permission.roleRequiredDescription') : t('explore.metricUsage.failed')}</p>
      )}
      {page.isError && (
        <button type="button" onClick={retry}>
          {t('common.retry')}
        </button>
      )}
      {!page.isError && page.hasNextPage && (
        <button type="button" disabled={page.isFetching} onClick={() => void page.fetchNextPage()}>
          {t('explore.metricUsage.more')}
        </button>
      )}
    </section>
  );
}

function MetricDefinitionLocation({ path }: { path: string }) {
  const { t } = useTranslation();
  const panel =
    /^\/spec\/panels\/([^/]+)\/spec\/queries\/(\d+)\/spec\/plugin\/spec\/query\/(?:metric\/name|plan\/queries\/(\d+)\/metric)$/u.exec(
      path
    );
  const location = panel
    ? t('explore.metricUsage.panelQuery', { panel: panel[1], query: Number(panel[2]) + 1 })
    : t('explore.metricUsage.expression');
  return (
    <details>
      <summary>
        {location}
        {panel?.[3] !== undefined && t('explore.metricUsage.sourceRow', { row: Number(panel[3]) + 1 })}
      </summary>
      <code>{path}</code>
    </details>
  );
}
