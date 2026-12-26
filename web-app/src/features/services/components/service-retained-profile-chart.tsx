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
import { HertzBeatMetricTimeSeriesResult, HertzBeatTimeZoneProvider } from '@/platform/perses';
import type { ExactTimeWindow } from '@/shared/query-context';
import { serviceChartMessages } from '../model/service-chart-messages';
import type { ServiceProfileType, ServiceRetainedProfileSeries } from '../model/service-profiling';
import type { ServiceRead } from '../model/services-model';
import styles from './service-profiling.module.css';

export function ServiceRetainedProfileChart({
  data,
  timeWindow,
  timeZone,
  type
}: {
  data: ServiceRead<ServiceRetainedProfileSeries>;
  timeWindow: ExactTimeWindow;
  timeZone: string;
  type: ServiceProfileType;
}) {
  const { t } = useTranslation();
  if (data.kind === 'idle' || data.kind === 'loading') return <p role="status">{t('services.state.loading')}</p>;
  if (data.kind !== 'ready') return <p role="status">{t('services.profiling.retainedTrendUnavailable')}</p>;
  if (data.data.points.length === 0) return <p role="status">{t('services.profiling.empty')}</p>;
  const title = t('services.profiling.retainedTrend');
  return (
    <figure className={styles.retainedTrend}>
      <figcaption>{title}</figcaption>
      <HertzBeatTimeZoneProvider timeZone={timeZone}>
        <HertzBeatMetricTimeSeriesResult
          title={title}
          ariaLabel={title}
          messages={serviceChartMessages(t)}
          variant="compact"
          timeSeriesDisplay="bar"
          timeSeriesLegend={false}
          query={{ signal: 'metrics', queryKind: 'time-series', timeWindow, metric: { name: type.id } }}
          outcome={{
            state: 'ready',
            truncated: false,
            data: {
              source: 'Pyroscope',
              timeWindow,
              series: [{ key: type.id, name: title, unit: type.unit, labels: {}, points: data.data.points }]
            }
          }}
        />
      </HertzBeatTimeZoneProvider>
    </figure>
  );
}
