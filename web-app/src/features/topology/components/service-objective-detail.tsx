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

import { useTranslation } from 'react-i18next';
import { formatShortLocalTimeRange } from '@/shared/time';
import type { ObjectiveEvidence, ObjectiveMode } from '../model/service-context';
import { objectiveFeedback, requestObjectiveWindow } from '../model/service-objective';
import type { objectiveResult, requestObjectiveValues } from '../model/service-objective';
import type { ServiceTrendScope } from '../model/service-trend';
import { BucketChart } from './service-map-trend';
import { ServiceUptimeResult } from './service-uptime-result';

export function ServiceObjectiveDetail({
  data,
  scope,
  mode,
  days,
  target,
  result
}: {
  data: ObjectiveEvidence;
  scope: ServiceTrendScope;
  mode: ObjectiveMode;
  days: number;
  target: number;
  result: ReturnType<typeof objectiveResult>;
}) {
  const { t, i18n } = useTranslation();
  const { objectiveUptime } = data;
  const evidence = {
    REQUESTS: data.objectiveRequests,
    METRIC: data.objectiveMetrics,
    MONITOR: objectiveUptime,
    TIME_SLICE: objectiveUptime
  }[mode];
  const window = requestObjectiveWindow(scope.window.to, days, evidence ?? null);
  const buckets = mode === 'REQUESTS' ? data.objectiveRequests?.buckets : undefined;
  const percent = new Intl.NumberFormat(i18n.language, { style: 'percent', maximumFractionDigits: 3 });
  const range = formatShortLocalTimeRange(window.from, window.to, {
    date: true,
    locale: i18n.language,
    timeZone: scope.zone
  });
  return (
    <>
      <p>{t('serviceMap.context.objective', { target: percent.format(target / 10_000), range })}</p>
      <ObjectiveBreakdown data={data} mode={mode} target={target} result={result} />
      {result && buckets?.length ? (
        <BucketChart
          measure="volume"
          buckets={buckets.map(bucket => ({ ...bucket, latencyP95Ms: null }))}
          window={window}
          zone={scope.zone}
        />
      ) : null}
    </>
  );
}

function ObjectiveBreakdown({
  data,
  mode,
  target,
  result
}: {
  data: ObjectiveEvidence;
  mode: ObjectiveMode;
  target: number;
  result: ReturnType<typeof objectiveResult>;
}) {
  const { t } = useTranslation();
  if (!result) return <p>{t(objectiveFeedback(data, mode))}</p>;
  if (mode === 'MONITOR' || mode === 'TIME_SLICE') {
    const uptime = data.objectiveUptime;
    return uptime?.status === 'MEASURED' ? <ServiceUptimeResult uptime={uptime} target={target} /> : null;
  }
  return <ObjectiveResult {...result} metric={mode === 'METRIC'} />;
}

function ObjectiveResult({
  total,
  errors,
  metric,
  values
}: {
  total: number;
  errors: number;
  metric: boolean;
  values: NonNullable<ReturnType<typeof requestObjectiveValues>>;
}) {
  const { t, i18n } = useTranslation();
  const number = new Intl.NumberFormat(i18n.language);
  const percent = new Intl.NumberFormat(i18n.language, { style: 'percent', maximumFractionDigits: 2 });
  return (
    <>
      <p>
        {t(metric ? 'serviceMap.context.goodEvents' : 'serviceMap.context.goodRequests', {
          good: number.format(values.good),
          total: number.format(total)
        })}
      </p>
      <p data-missed={!values.met}>{t(values.met ? 'serviceMap.context.met' : 'serviceMap.context.missed')}</p>
      <p>
        {t('serviceMap.context.requestBudgetUse', {
          errors: number.format(errors),
          allowed: number.format(values.allowedErrors)
        })}
        {values.budgetRemainingRate !== null &&
          ' · ' +
            t('serviceMap.context.requestBudgetRemaining', { remaining: percent.format(values.budgetRemainingRate) })}
      </p>
    </>
  );
}
