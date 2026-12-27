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
import { alertRoutePaths } from '@/shared/navigation/app-paths';
import type { BurnRateConfiguration, BurnRateEvaluation } from '../model/service-context';
import type { ServiceTrendScope } from '../model/service-trend';
import { MapNavigationLink } from './map-navigation-link';
import styles from './service-context.module.css';

export function ServiceBurnRateEvidence({
  configuration,
  evaluation,
  scope
}: {
  configuration: BurnRateConfiguration;
  evaluation: BurnRateEvaluation;
  scope: ServiceTrendScope;
}) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const stamp = new Intl.DateTimeFormat(locale, {
    dateStyle: 'short',
    timeStyle: 'medium',
    timeZone: scope.zone
  });
  const source = scope.source;
  const url = new URLSearchParams({
    serviceName: source.observation?.name ?? source.entityName,
    serviceNamespace: source.observation?.namespace ?? source.namespace,
    environment: source.observation?.environment ?? source.environment
  });
  return (
    <details className={styles.section}>
      <summary>
        {t('serviceMap.context.burn.title')}
        <span data-missed={evaluation.state === 'FIRING'}>{t('serviceMap.context.burn.' + evaluation.state)}</span>
      </summary>
      {configuration.enabled && (
        <>
          <p>
            {t('serviceMap.context.burn.targetAndThreshold', {
              target: t('serviceMap.context.days', { count: configuration.targetDays }),
              threshold: number.format(configuration.threshold)
            })}
          </p>
          <p>
            {t('serviceMap.context.burn.windowResult', {
              minutes: configuration.longMinutes,
              rate: rateLabel(evaluation.longRate, number)
            })}
            {' · '}
            {t('serviceMap.context.burn.windowResult', {
              minutes: configuration.shortMinutes,
              rate: rateLabel(evaluation.shortRate, number)
            })}
          </p>
          <p>
            <time dateTime={new Date(evaluation.end).toISOString()}>{stamp.format(evaluation.end)}</time>
            {scope.zone && ' ' + scope.zone}
          </p>
        </>
      )}
      <MapNavigationLink to={alertRoutePaths.center + '?' + url.toString()}>
        {t('serviceMap.context.burn.alertCenter')}
      </MapNavigationLink>
    </details>
  );
}

function rateLabel(rate: BurnRateEvaluation['longRate'], number: Intl.NumberFormat) {
  if (!rate) return '—';
  if (rate.minimum === rate.maximum) return number.format(rate.minimum) + '×';
  return number.format(rate.minimum) + '–' + number.format(rate.maximum) + '×';
}
