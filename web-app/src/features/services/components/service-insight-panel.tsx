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

import { Segmented } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ServicesQuery } from '@/shared/navigation/services-path';
import type { ServiceInsights } from '../model/service-insights';
import type { ServiceLogInsights } from '../model/service-log-insights';
import type { ServiceRead } from '../model/services-model';
import { ServiceInsightResults } from './service-insight-results';
import { insightSource, type InsightSource } from './service-insight-source';
import section from './observed-service.module.css';
import styles from './service-insight-panel.module.css';

type Props = {
  query: ServicesQuery;
  result: ServiceRead<ServiceInsights>;
  logs: ServiceRead<ServiceLogInsights>;
  extraSources?: InsightSource[];
};

export function ServiceInsightPanel({ result, logs, query, extraSources = [] }: Props) {
  const { t, i18n } = useTranslation();
  const [expanded, setExpanded] = useState<boolean | undefined>(query.insightSource ? true : undefined);
  const [choice, select] = useState(query.insightSource);
  const count = (data: ServiceInsights | ServiceLogInsights) =>
    data.comparableGroups > 0 ? data.totalFindings : undefined;
  const results = (data: ServiceInsights | ServiceLogInsights) => (
    <ServiceInsightResults data={data} query={{ ...query, insightSource: 'logs' in data ? 'logs' : 'apm' }} />
  );
  const sources = [
    insightSource('apm', result, count, results),
    insightSource('logs', logs, count, results),
    ...extraSources
  ].filter(source => source.kind !== 'idle');
  const active = selectSource(sources, choice);
  if (!active) return null;
  const total = sources.reduce((sum, source) => sum + (source.count ?? 0), 0);
  const measured = sources.every(source => source.count !== undefined);
  const open = expanded ?? total > 0;
  return (
    <details className={section.evidenceSection} open={open}>
      <summary
        onClick={event => {
          event.preventDefault();
          setExpanded(!open);
        }}
      >
        {t('services.insights.title')}
        {(total > 0 || measured) && <span className={styles.count}>{total.toLocaleString(i18n.language)}</span>}
      </summary>
      {sources.length > 1 && (
        <Segmented<InsightSource['value']>
          className={section.views}
          size="small"
          aria-label={t('services.insights.source')}
          value={active.value}
          onChange={select}
          options={sources.map(({ value, count }) => ({
            value,
            label:
              t('services.insights.' + value) + (count === undefined ? '' : ' · ' + count.toLocaleString(i18n.language))
          }))}
        />
      )}
      {active.kind === 'ready' ? active.results : <p role="status">{t('services.state.' + active.kind)}</p>}
    </details>
  );
}

function selectSource(sources: InsightSource[], choice: ServicesQuery['insightSource']) {
  return (
    sources.find(source => source.value === choice) ??
    sources.find(source => (source.count ?? 0) > 0) ??
    sources.find(source => source.count !== undefined) ??
    sources[0]
  );
}
