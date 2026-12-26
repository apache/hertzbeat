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

import { Button } from 'antd';
import { useTranslation } from 'react-i18next';
import type { ServiceProfileInsights } from '../model/service-profile-insights';
import styles from './service-insight-panel.module.css';

type Finding = ServiceProfileInsights['findings'][number];
type Props = { data: ServiceProfileInsights; openProfile: (profileType: string, frame: string) => void };

export function ServiceProfileInsightResults({ data, openProfile }: Props) {
  const { t } = useTranslation();
  return (
    <>
      <dl className={styles.populations} aria-label={t('services.profileInsights.coverage')}>
        {(['cpu', 'mutex'] as const).map(family => {
          const state = data.coverage[family];
          const hasFinding = data.findings.some(row => (row.kind === 'LOCK_CONTENTION' ? 'mutex' : 'cpu') === family);
          const label = state === 'MEASURED' && !hasFinding ? 'measuredNone' : 'states.' + state;
          return (
            <div key={family}>
              <dt>{t(family === 'cpu' ? 'services.profiling.cpu' : 'services.profiling.contentionTime')}</dt>
              <dd>{t('services.profileInsights.' + label)}</dd>
            </div>
          );
        })}
      </dl>
      {data.findings.length > 0 && (
        <ul className={styles.results}>
          {data.findings.map(row => (
            <li key={row.kind}>
              <div className={styles.heading}>
                <strong>{t('services.profileInsights.kinds.' + row.kind)}</strong>
                <Button
                  type="link"
                  size="small"
                  aria-label={t('services.profileInsights.openFrame', { frame: row.frame })}
                  onClick={() => openProfile(row.profileType, row.frame)}
                >
                  <code>{row.frame}</code>
                </Button>
              </div>
              <dl className={styles.populations}>
                <FrameMeasurement row={row} period="current" />
                <FrameMeasurement row={row} period="baseline" />
              </dl>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function FrameMeasurement({ row, period }: { row: Finding; period: 'current' | 'baseline' }) {
  const { t, i18n } = useTranslation();
  const value = row[period];
  if (!value) return null;
  const seconds = value.weightNs >= 1e9;
  const weight = new Intl.NumberFormat(i18n.language, {
    style: 'unit',
    unit: seconds ? 'second' : 'millisecond',
    maximumSignificantDigits: 4
  }).format(value.weightNs / (seconds ? 1e9 : 1e6));
  const share = new Intl.NumberFormat(i18n.language, { style: 'percent', maximumSignificantDigits: 4 });
  const label =
    row.kind === 'LOCK_CONTENTION'
      ? 'services.profileInsights.mutexMeasurement'
      : 'services.profileInsights.cpuMeasurement';
  return (
    <div>
      <dt>{t('services.profileInsights.' + period)}</dt>
      <dd>
        {t(label, {
          weight,
          share: share.format(value.weightNs / value.totalNs),
          matched: value.samples.toLocaleString(i18n.language),
          total: value.totalSamples.toLocaleString(i18n.language)
        })}
      </dd>
    </div>
  );
}
