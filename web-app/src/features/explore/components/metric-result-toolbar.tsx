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

import { CopyOutlined } from '@ant-design/icons';
import { Button, Flex } from 'antd';
import type { ReactNode } from 'react';
import type { ExactTimeWindow } from '@/shared/query-context';
import { MetricViewSelector } from './metric-composition-result';
import { MetricChartActions } from './metric-chart-actions';
import type { MetricExploreQuery } from '../model/explore-query';
import type { MetricConsole } from '../model/explore-signal-contract';
import { MetricResultExport } from './metric-result-export';
import type { TFunction } from 'i18next';
import {
  type MetricView,
  type MetricSeries,
  metricPoints,
  metricAxisDataExtent,
  type MetricSourceResult
} from '@/platform/perses';

import type { MetricResultDisplay, useMetricResultDisplay } from './metric-result-display';
import { useEvidenceCopy } from './explore-evidence-copy';
import styles from './metric-ready-result.module.css';

export function MetricResultToolbar({
  received,
  display,
  onDisplayChange,
  t
}: {
  received: number;
  display: MetricResultDisplay;
  onDisplayChange: (display: MetricResultDisplay) => void;
  t: TFunction;
}) {
  return (
    <div className={styles.toolbar}>
      <span className={styles.count}>{t('exploreMetric.receivedSamples', { count: received })}</span>
      <div className={styles.display} role="group" aria-label={t('exploreMetric.resultDisplay')}>
        {(['chart', 'table'] as const).map(mode => (
          <Button
            key={mode}
            color={display === mode ? 'primary' : 'default'}
            variant={display === mode ? 'filled' : 'text'}
            aria-pressed={display === mode}
            onClick={() => onDisplayChange(mode)}
          >
            {t(`exploreMetric.${mode}`)}
          </Button>
        ))}
      </div>
    </div>
  );
}

type ExecutedQueryProps = { query: string | null; t: TFunction; sources?: readonly MetricSourceResult[] | undefined };

export function MetricExecutedQuery({ query, t, sources }: ExecutedQueryProps) {
  const { copy, status, sequence } = useEvidenceCopy(query ?? '');
  if (!query) return null;
  return (
    <details className={styles.disclosure}>
      <summary>{t('exploreMetric.responseQuery')}</summary>
      {sources?.map(source => (
        <ExecutedSource key={source.refId} source={source} t={t} />
      ))}
      <div className={styles.queryActions}>
        <Button
          type="text"
          icon={<CopyOutlined aria-hidden />}
          onClick={() => {
            void copy();
          }}
        >
          {t('exploreMetric.copyQuery')}
        </Button>
        <span role="status" aria-live="polite" aria-atomic="true" aria-label={t('explore.perses.copyStatus')}>
          {status !== 'idle' && (
            <span key={sequence}>
              {t(status === 'copied' ? 'exploreMetric.queryCopied' : 'exploreMetric.queryCopyFailed')}
            </span>
          )}
        </span>
      </div>
      <pre tabIndex={0} aria-label={t('exploreMetric.responseQuery')}>
        {query}
      </pre>
    </details>
  );
}

function ExecutedSource({ source, t }: { source: MetricSourceResult; t: TFunction }) {
  const { equivalentMetrics, referenceTable } = source.provenance ?? {};
  if (!equivalentMetrics?.length && !referenceTable) return null;
  const reference = source.refId.toUpperCase();
  return (
    <dl className={styles.mapping}>
      {Boolean(equivalentMetrics?.length) && (
        <>
          <dt>
            {reference} · {t('explore.metricComposition.telemetryModes.combined')}
          </dt>
          <dd>{equivalentMetrics?.join(' · ')}</dd>
        </>
      )}
      {referenceTable && (
        <>
          <dt>
            {reference} · {t('explore.referenceTables.table')}
          </dt>
          <dd>
            {referenceTable.name} · {referenceTable.revision}
          </dd>
        </>
      )}
    </dl>
  );
}

export type MetricActionContext = {
  onViewChange?: ((view: MetricView) => void) | undefined;
  data: MetricConsole;
  query: MetricExploreQuery;
  timeWindow: ExactTimeWindow;
  revision: number;
  t: TFunction;
  openIncident?: (() => void) | undefined;
};

function metricSeriesExtent(series: MetricSeries[]) {
  return metricAxisDataExtent(series.flatMap(item => metricPoints(item).map(point => point.value)));
}

export function MetricResultActions({
  plotActions,
  props,
  view,
  series,
  panelId,
  openAlert,
  preference,
  received
}: {
  props: MetricActionContext;
  view: MetricView;
  series: MetricSeries[];
  panelId: string;
  openAlert: (() => void) | undefined;
  preference: ReturnType<typeof useMetricResultDisplay>;
  received: number;
  plotActions: ReactNode;
}) {
  const { onViewChange, openIncident, revision, query, timeWindow, t, data } = props;
  const [legacyDisplay, setDisplay] = preference;
  const actions = (
    <Flex wrap align="center" gap="var(--hb-toolbar-gap)">
      {plotActions}
      {(openAlert || openIncident) && <MetricChartActions onDeclare={openIncident} onAlert={openAlert} />}
      <MetricResultExport
        key={`${revision}:${query.metricView ?? ''}`}
        {...{ series, timeWindow, t }}
        received={received}
        executedQuery={data.query}
      />
    </Flex>
  );
  return onViewChange ? (
    <MetricViewSelector
      panelId={panelId}
      view={view}
      onChange={onViewChange}
      units={series.map(item => item.unit)}
      dataExtent={metricSeriesExtent(series)}
    >
      {actions}
    </MetricViewSelector>
  ) : (
    <>
      <MetricResultToolbar received={received} display={legacyDisplay} onDisplayChange={setDisplay} t={t} />
      {actions}
    </>
  );
}
