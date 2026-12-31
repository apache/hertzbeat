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
import type { EntityRedSignal } from '@/features/entity/queries';
import { redTrendDisplay } from '@/shared/service-catalog/red-trend';
import {
  HertzBeatMetricTimeSeriesResult,
  HertzBeatTimeZoneProvider,
  type HertzBeatPersesPrimitiveMessages
} from '@/platform/perses';
import styles from './services-view.module.css';

type ReadyRed = Extract<EntityRedSignal, { state: 'ready' }>;
const panels = [
  { key: 'requestCount', label: 'services.requests', unit: '', display: 'bar' },
  { key: 'errorRate', label: 'services.errorRate', unit: '%', display: 'line' },
  { key: 'latencyP95Ms', label: 'services.latencyP95', unit: 'ms', display: 'line' }
] as const;

export function ServiceRedTrends({ red, timeZone = 'UTC' }: { red: ReadyRed; timeZone?: string | undefined }) {
  const { t } = useTranslation();
  const timeWindow = { from: red.window.start, to: red.window.end };
  const messages = primitiveMessages(t);
  return (
    <HertzBeatTimeZoneProvider timeZone={timeZone}>
      <div className={styles.redTrends}>
        {panels.map(panel => {
          const label = `${t(panel.label)}${panel.unit ? ` (${panel.unit})` : ''}`;
          const points = red.series.flatMap(point => {
            const value = point[panel.key];
            return value == null
              ? []
              : [{ timestamp: point.timestamp, value: panel.key === 'errorRate' ? value * 100 : value }];
          });
          return (
            <figure key={panel.key}>
              <figcaption>{label}</figcaption>
              {points.length ? (
                <HertzBeatMetricTimeSeriesResult
                  className={styles.redChart}
                  title={label}
                  ariaLabel={label}
                  messages={messages}
                  variant="fill"
                  timeSeriesDisplay={panel.display === 'bar' ? 'bar' : redTrendDisplay(red, points)}
                  query={{ signal: 'metrics', queryKind: 'time-series', timeWindow, metric: { name: panel.key } }}
                  outcome={{
                    state: 'ready',
                    truncated: false,
                    data: {
                      timeWindow,
                      source: red.source,
                      series: [{ key: panel.key, name: label, unit: panel.unit, labels: {}, points }]
                    }
                  }}
                />
              ) : (
                <p className={styles.note}>{t('services.unknown')}</p>
              )}
            </figure>
          );
        })}
      </div>
    </HertzBeatTimeZoneProvider>
  );
}

function primitiveMessages(t: ReturnType<typeof useTranslation>['t']): HertzBeatPersesPrimitiveMessages {
  return {
    loading: t('entity.signals.query.loading'),
    empty: t('entity.signals.query.empty'),
    truncated: t('entity.signals.query.truncated'),
    truncationUnknown: t('entity.signals.query.truncationUnknown'),
    runtimeError: t('entity.signals.query.runtimeError'),
    failures: {
      'perses.query.invalid': t('entity.signals.query.invalid'),
      'perses.query.permission': t('entity.signals.query.permission'),
      'perses.query.overloaded': t('entity.signals.query.overloaded'),
      'perses.query.unavailable': t('entity.signals.query.unavailable'),
      'perses.query.contract': t('entity.signals.query.contract')
    }
  };
}
