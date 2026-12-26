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
import type { ServiceContext } from '../model/service-context';
import { requestObjectiveValues, uptimeTargetMet } from '../model/service-objective';

type Uptime = Extract<NonNullable<ServiceContext['objectiveUptime']>, { status: 'MEASURED' }>;

export function ServiceUptimeResult({ uptime, target }: { uptime: Uptime; target: number }) {
  const { t, i18n } = useTranslation();
  const { upMillis, downMillis, unknownMillis } = uptime;
  const met = uptimeTargetMet(uptime, target);
  const budget = unknownMillis === 0 ? requestObjectiveValues(upMillis + downMillis, downMillis, target) : null;
  const percent = new Intl.NumberFormat(i18n.language, { style: 'percent', maximumFractionDigits: 2 });
  const format = (value: number) => formatUptimeDuration(value, i18n.language);
  return (
    <>
      <p>{t('serviceMap.context.uptimeEvidence', { up: format(upMillis), down: format(downMillis) })}</p>
      {unknownMillis > 0 && <p>{t('serviceMap.context.unknownUptime', { duration: format(unknownMillis) })}</p>}
      <p data-missed={met === false}>{t(uptimeStatus(met))}</p>
      {budget && (
        <p>
          {t('serviceMap.context.uptimeBudget', { down: format(downMillis), allowed: format(budget.allowedErrors) })}
          {budget.budgetRemainingRate !== null &&
            ' · ' +
              t('serviceMap.context.requestBudgetRemaining', { remaining: percent.format(budget.budgetRemainingRate) })}
        </p>
      )}
    </>
  );
}

function uptimeStatus(met: boolean | undefined) {
  if (met === undefined) return 'serviceMap.context.uptimePartial';
  return met ? 'serviceMap.context.met' : 'serviceMap.context.missed';
}

function formatUptimeDuration(value: number, locale: string) {
  const [unit, step] = (
    [
      ['day', 86_400_000],
      ['hour', 3_600_000],
      ['minute', 60_000],
      ['second', 1000]
    ] as const
  ).find(([, step]) => value >= step) ?? ['second', 1000];
  return new Intl.NumberFormat(locale, { style: 'unit', unit, maximumFractionDigits: 3 }).format(value / step);
}
