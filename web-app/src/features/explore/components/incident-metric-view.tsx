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
import { buildMetricSampleSnapshot } from '../model/metric-sample-model';
import { useTranslation } from 'react-i18next';
import { HertzBeatTimeZoneProvider, parseMetricView, visibleMetricSeries, type MetricSeries } from '@/platform/perses';
import type { MetricConsole } from '../model/explore-signal-contract';
import { createExploreMetricPersesResult } from '../model/explore-perses-result-model';
import type { IncidentMetricQuery } from '../model/incident-metric-query';
import { explorePersesMessages } from './explore-perses-messages';
import { MetricResultVisualization } from './metric-result-visualization';
import { MetricOutputCanvas } from './metric-output-status';

export function IncidentMetricView({
  data,
  query,
  allSeries
}: {
  data: MetricConsole;
  query: IncidentMetricQuery;
  allSeries: MetricSeries[];
}) {
  const { t } = useTranslation();
  const timeWindow = { from: query.start, to: query.end };
  const view = parseMetricView(query.metricView);
  const series = visibleMetricSeries(allSeries, view);
  const result = series.length ? createExploreMetricPersesResult(query, data, timeWindow, 0, series) : undefined;
  return (
    <HertzBeatTimeZoneProvider timeZone={query.timeZone}>
      <IncidentQueryStatus data={data} />
      <MetricOutputCanvas {...{ data, series, view, query, t }} />
      <MetricResultVisualization
        {...{
          display: view.mode,
          snapshot: buildMetricSampleSnapshot(series),
          series,
          allSeries,
          view,
          data,
          query,
          timeWindow,
          revision: 0,
          t,
          result
        }}
      />
    </HertzBeatTimeZoneProvider>
  );
}

function IncidentQueryStatus({ data }: { data: MetricConsole }) {
  const { t } = useTranslation();
  return (
    <>
      {data.composition?.sources
        .filter(source => source.failure || source.state !== 'ready')
        .map(source => (
          <p role="status" key={source.refId}>
            {source.refId.toUpperCase()} ·{' '}
            {source.failure
              ? explorePersesMessages(t).failures[source.failure.messageKey]
              : t(`explore.metricComposition.states.${source.state}`)}
          </p>
        ))}
      {data.composition?.formulas
        .filter(formula => formula.state !== 'ready')
        .map(formula => (
          <p role="status" key={formula.id}>
            {formula.id.toUpperCase()} ·{' '}
            {formula.reason
              ? t(`explore.metricComposition.reasons.${formula.reason}`)
              : t(`explore.metricComposition.states.${formula.state}`)}
          </p>
        ))}
    </>
  );
}
