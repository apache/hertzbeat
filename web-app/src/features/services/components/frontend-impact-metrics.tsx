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

import type { PropsWithChildren } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import type { FrontendMetrics, ServiceFrontendImpact } from '../model/service-frontend-impact';
import styles from './frontend-activity.module.css';

type Unit = 'count' | 'rate' | 'ms';
const metrics: Array<{ key: string; unit: Unit; read: (data: FrontendMetrics) => number | null }> = [
  { key: 'users', unit: 'count', read: data => data.users.distinct },
  { key: 'accounts', unit: 'count', read: data => data.accounts.distinct },
  { key: 'sessions', unit: 'count', read: data => data.sessions.distinct },
  { key: 'requests', unit: 'count', read: data => (data.status === 'NO_BACKEND_DATA' ? null : data.browserRequests) },
  { key: 'conversion', unit: 'rate', read: data => data.conversion.averageJourneyRate },
  { key: 'latency', unit: 'ms', read: data => data.frontendP95Ms },
  { key: 'errorRate', unit: 'rate', read: data => data.errorRate }
];

function format(value: number | null, unit: Unit, delta: boolean, locale: string, t: TFunction) {
  if (value === null) return t('services.frontendActivity.unknown');
  const precision = { maximumFractionDigits: 2, signDisplay: delta ? 'exceptZero' : 'auto' } as const;
  if (unit === 'rate' && delta) {
    const points = new Intl.NumberFormat(locale, precision).format(value * 100);
    return t('services.frontendActivity.points', { value: points });
  }
  const options: Intl.NumberFormatOptions =
    unit === 'ms' ? { style: 'unit', unit: 'millisecond' } : { style: unit === 'rate' ? 'percent' : 'decimal' };
  return new Intl.NumberFormat(locale, { ...options, ...precision }).format(value);
}

export function FrontendActivityTable({ caption, children }: PropsWithChildren<{ caption: string }>) {
  return (
    <div className={styles.tableViewport}>
      <table className={styles.table}>
        <caption>{caption}</caption>
        {children}
      </table>
    </div>
  );
}

export function FrontendImpactMetrics({ data }: { data: ServiceFrontendImpact }) {
  const { t, i18n } = useTranslation();
  const compare = data.previous && data.previous.status !== 'NO_BACKEND_DATA' ? data.previous : null;
  const headings = compare ? ['metric', 'current', 'previous', 'change'] : ['metric', 'current'];
  return (
    <>
      <FrontendActivityTable caption={t('services.frontendActivity.summary')}>
        <thead>
          <tr>
            {headings.map(key => (
              <th key={key} scope="col">
                {t('services.frontendActivity.' + key)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {metrics.map(({ key, unit, read }) => {
            const current = read(data);
            const previous = compare ? read(compare) : null;
            const change = current === null || previous === null ? null : current - previous;
            return (
              <tr key={key}>
                <th scope="row">{t('services.frontendActivity.' + key)}</th>
                <td>{format(current, unit, false, i18n.language, t)}</td>
                {compare && (
                  <>
                    <td>{format(previous, unit, false, i18n.language, t)}</td>
                    <td>{format(change, unit, true, i18n.language, t)}</td>
                  </>
                )}
              </tr>
            );
          })}
        </tbody>
      </FrontendActivityTable>
      {!compare && <p className={styles.coverage}>{t('services.frontendActivity.noComparison')}</p>}
    </>
  );
}

export function FrontendAffectedIdentities({ data }: { data: ServiceFrontendImpact }) {
  const { t, i18n } = useTranslation();
  const format = new Intl.NumberFormat(i18n.language);
  const coverage = (known: number, total: number) => format.format(known) + ' / ' + format.format(total);
  return (
    <FrontendActivityTable caption={t('services.frontendActivity.audience')}>
      <thead>
        <tr>
          {['identity', 'affected', 'identified', 'affectedIdentified'].map(key => (
            <th key={key} scope="col">
              {t('services.frontendActivity.' + key)}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {(['users', 'accounts', 'sessions'] as const).map(key => {
          const row = data[key];
          return (
            <tr key={key}>
              <th scope="row">{t('services.frontendActivity.' + key)}</th>
              <td>{row.affected === null ? t('services.frontendActivity.unknown') : format.format(row.affected)}</td>
              <td>{coverage(row.identifiedRequests, data.browserRequests)}</td>
              <td>{coverage(row.affectedIdentifiedRequests, data.affectedBrowserRequests)}</td>
            </tr>
          );
        })}
      </tbody>
    </FrontendActivityTable>
  );
}
