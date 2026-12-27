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
import {
  HertzBeatMetricTimeSeriesResult,
  HertzBeatTimeZoneProvider,
  type HertzBeatMetricQueryOutcome,
  type HertzBeatPersesPrimitiveMessages
} from '@/platform/perses';
import { redBucketWindow, redTrendDisplay } from '@/shared/service-catalog/red-trend';
import type { EntityRedReadySignal } from '../model/entity-signal-contract';
import type { EntitySignalViewState } from '../model/entity-signal-view-model';
import { EntitySignalSection } from './entity-signal-section';
import styles from './entity-signal-view.module.css';

type ReadyState = Extract<EntitySignalViewState, { kind: 'ready' }>;

const panels = [
  { key: 'requestRate', metric: 'request_rate_per_second' },
  { key: 'errorRate', metric: 'error_rate' },
  { key: 'latencyP95', metric: 'latency_p95_ms' }
] as const;

export function EntitySignalMetricsSection({
  state,
  messages,
  open
}: {
  state: ReadyState;
  messages: HertzBeatPersesPrimitiveMessages;
  open: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { red, redMetrics } = state;
  if (state.capabilities.metrics !== 'available' || red?.state !== 'ready' || !redMetrics) return null;
  const { from, to } = redBucketWindow(red);
  const locale = i18n.resolvedLanguage || i18n.language;
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const percent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 2 });
  const summary = red.summary;
  const values = {
    requestRate: to > from ? number.format((summary.requestCount * 1000) / (to - from)) + '/s' : '—',
    errorRate: percent.format(summary.errorRate),
    latencyP95: summary.latencyP95Ms == null ? '—' : number.format(summary.latencyP95Ms) + ' ms'
  };
  return (
    <EntitySignalSection
      title={t('entity.signals.sections.metrics')}
      action={open}
      summary={
        <span className={styles.requests}>
          {t('entity.signals.red.requests')} <strong>{number.format(summary.requestCount)}</strong>
        </span>
      }
    >
      <HertzBeatTimeZoneProvider timeZone={state.plan.anchor.window.timeZone}>
        <div className={styles.metricGrid}>
          {panels.map(({ key, metric }) => {
            const title = t(`entity.signals.red.${key}`);
            return (
              <figure key={key} aria-label={title}>
                <figcaption>
                  <span>{title}</span>
                  <strong>{values[key]}</strong>
                </figcaption>
                <RedMetricPanel
                  red={red}
                  title={title}
                  ariaLabel={t(`entity.signals.aria.${key}`)}
                  outcome={redMetrics[key]}
                  metric={metric}
                  messages={messages}
                />
              </figure>
            );
          })}
        </div>
      </HertzBeatTimeZoneProvider>
    </EntitySignalSection>
  );
}

function RedMetricPanel({
  red,
  title,
  ariaLabel,
  messages,
  metric,
  outcome
}: {
  red: EntityRedReadySignal;
  title: string;
  ariaLabel: string;
  messages: HertzBeatPersesPrimitiveMessages;
  metric: string;
  outcome: HertzBeatMetricQueryOutcome;
}) {
  if (outcome.state !== 'ready') return null;
  return (
    <HertzBeatMetricTimeSeriesResult
      title={title}
      ariaLabel={ariaLabel}
      variant="compact"
      timeSeriesLegend={false}
      timeSeriesAppearance="workbench"
      timeSeriesDisplay={redTrendDisplay(red, outcome.data.series[0]?.points ?? [])}
      messages={messages}
      query={{
        signal: 'metrics',
        queryKind: 'time-series',
        timeWindow: outcome.data.timeWindow,
        metric: { name: metric }
      }}
      outcome={outcome}
    />
  );
}
