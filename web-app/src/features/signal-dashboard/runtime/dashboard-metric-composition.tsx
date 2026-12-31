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
import { HertzBeatMetricTimeSeriesResult, MetricNumberResult, NativeHistogramChart } from '@/platform/perses';
import type { HertzBeatMetricCompositionQuery, HertzBeatMetricQuery, HertzBeatQueryOutcome } from '@/platform/perses';
import { compositionSeries, metricOutputLabels, type MetricComposition } from '@/platform/perses';
import { visibleMetricSeries, type MetricView } from '@/platform/perses';
import { metricSplitDomain, splitMetricSeries, metricSplitTitle } from '@/platform/perses';
import {
  metricChartPresentation,
  metricChartScaleValid,
  type MetricAxisDomain,
  metricDisplayData
} from '@/platform/perses';
import { MetricSampleTable } from '@/platform/perses';
import type { MetricSeries } from '@/platform/perses';
import type { DashboardPanelRuntimeProps } from '../model/dashboard-panel-runtime-model';
import styles from './dashboard-metric-composition.module.css';

type Props = {
  query: HertzBeatMetricCompositionQuery | HertzBeatMetricQuery;
  outcome: HertzBeatQueryOutcome<MetricComposition>;
  view: MetricView;
  title: string;
  messages: DashboardPanelRuntimeProps['messages'];
  runtimeIdentity: string;
  timeZone?: string | undefined;
};
export function DashboardMetricComposition(props: Props) {
  const { t } = useTranslation();
  const { outcome, view } = props;
  if (outcome.state === 'error') return <p role="alert">{props.messages.failures[outcome.error.messageKey]}</p>;
  if (outcome.state !== 'ready') return <p role="status">{props.messages.empty}</p>;
  const all = compositionSeries(outcome.data);
  const visible = visibleMetricSeries(all, view);
  return (
    <div className={styles.result}>
      <CompositionUnits series={visible} />
      <CompositionStatus data={outcome.data} messages={props.messages} />
      {!visible.length ? (
        <p role="status">
          {t(
            visibleMetricSeries(all, { ...view, hidden: [] }).length
              ? 'explore.metricComposition.allHidden'
              : 'explore.metricComposition.noOutputs'
          )}
        </p>
      ) : view.mode === 'number' ? (
        <MetricNumberResult
          series={visible}
          calculation={view.numberCalculation ?? 'latest'}
          timeZone={props.timeZone}
          t={t}
        />
      ) : view.mode === 'table' ? (
        <MetricSampleTable context="dashboard" t={t} series={visible} timeZone={props.timeZone} />
      ) : (
        <CompositionGraphs {...props} visible={visible} ranking={all} />
      )}
    </div>
  );
}

function CompositionGraphs({
  visible,
  ranking,
  ...props
}: Props & { visible: MetricSeries[]; ranking: MetricSeries[] }) {
  const { t } = useTranslation();
  const { view } = props;
  const presentation = metricChartPresentation(visible, view);
  if (!presentation)
    return <p role="status">{t('explore.metricChart.incompatibleUnit', { unit: view.chart?.displayUnit })}</p>;
  const { chart, series } = presentation;
  if (view.mode !== 'split')
    return <CompositionChart {...props} series={series} domain={chart && { min: chart.min, max: chart.max }} />;
  const split = splitMetricSeries(series, view, ranking);
  const domain = view.splitScale === 'independent' ? undefined : metricSplitDomain(split.groups);
  return (
    <>
      <p>{t('explore.metricComposition.meanOf', { ref: split.rankBy })}</p>
      <p>{t('explore.metricComposition.splitBounds', { shown: split.groups.length, total: split.total })}</p>
      {!split.groups.length && <p role="status">{t('explore.metricComposition.chooseSplit')}</p>}
      {split.groups.map(group => (
        <section key={group.key}>
          <h4>{metricSplitTitle(split.dimensions, group.values, t('explore.metricComposition.missingLabel'))}</h4>
          <CompositionChart {...props} series={group.series} domain={domain} />
        </section>
      ))}
    </>
  );
}
function CompositionStatus({ data, messages }: { data: MetricComposition; messages: Props['messages'] }) {
  const { t } = useTranslation();
  const labels = metricOutputLabels(data.plan);
  return (
    <div className={styles.status}>
      {[
        ...data.sources.map(source => ({ id: source.refId, state: source.state, failure: source.failure })),
        ...data.formulas
      ].map(row => (
        <span key={row.id}>
          {labels.get(row.id) ?? row.id} ·{' '}
          {'failure' in row && row.failure
            ? messages.failures[row.failure.messageKey]
            : t(`explore.metricComposition.states.${row.state}`)}
          {'expression' in row ? ` · ${row.expression}` : ''}
          {'reason' in row && row.reason ? ` · ${t(`explore.metricComposition.reasons.${row.reason}`)}` : ''}
        </span>
      ))}
    </div>
  );
}
function CompositionChart(props: Props & { series: MetricSeries[]; domain?: MetricAxisDomain | undefined }) {
  const { t } = useTranslation();
  const chart = props.view.chart;
  if (!metricChartScaleValid(props.series, props.domain, chart?.display))
    return <p role="alert">{t('explore.metricChart.unsafeRange')}</p>;
  return (
    <NativeHistogramChart series={props.view.mode === 'chart' ? props.series : []} mode={props.view.distribution}>
      <div className={styles.chart}>
        <HertzBeatMetricTimeSeriesResult
          title={props.title}
          ariaLabel={props.title}
          query={props.query}
          outcome={{
            state: 'ready',
            data: metricDisplayData(props.series, props.query.timeWindow),
            truncated: 'unknown'
          }}
          messages={props.messages}
          runtimeIdentity={props.runtimeIdentity}
          variant="fill"
          timeSeriesDisplay={chart?.display}
          timeSeriesAppearance="workbench"
          timeSeriesStyle={chart}
          timeSeriesLegend={chart?.legend}
          timeSeriesYDomain={props.domain}
          timeWindowChangeEnabled={false}
        />
      </div>
    </NativeHistogramChart>
  );
}
function CompositionUnits({ series }: { series: MetricSeries[] }) {
  const { t } = useTranslation();
  const units = [...new Set(series.flatMap(item => (item.unit ? [item.unit] : [])))];
  return (
    <>
      {units.length > 1 && <p role="note">{t('explore.metricComposition.mixedUnits', { units: units.join(', ') })}</p>}
      {series.some(item => !item.unit) && <p role="note">{t('explore.metricComposition.unknownUnits')}</p>}
    </>
  );
}
