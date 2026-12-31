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

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatShortLocalTimeRange } from '@/shared/time';
import { largestSeriesIncrease, tagChanges, type CardinalityBucket } from '../model/metric-cardinality';
import styles from './metric-inventory-table.module.css';

type Props = { buckets: CardinalityBucket[]; timeZone: string };

export function MetricCardinalityResults({ buckets, timeZone }: Props) {
  const { t, i18n } = useTranslation();
  const [selection, setSelection] = useState<number>();
  const selected = selection && selection < buckets.length ? selection : largestSeriesIncrease(buckets);
  const times = buckets.map(row => formatShortLocalTimeRange(row.start, row.end, { locale: i18n.language, timeZone }));
  if (!buckets.some(row => row.samples > 0)) return <p>{t('explore.metricCardinality.empty')}</p>;
  return (
    <>
      <p>{t('explore.metricCardinality.scope')}</p>
      <table className={styles.cardinality}>
        <caption>{t('explore.metricCardinality.observations')}</caption>
        <thead>
          <tr>
            <th scope="col">{t('explore.metricCardinality.interval')}</th>
            <th scope="col">{t('explore.metricCardinality.series')}</th>
            <th scope="col">{t('explore.metricCardinality.samples')}</th>
          </tr>
        </thead>
        <tbody>
          {buckets.map((row, i) => (
            <tr key={row.start}>
              <th scope="row" title={new Date(row.start).toISOString() + ' – ' + new Date(row.end).toISOString()}>
                {times[i]}
              </th>
              <td>{row.series}</td>
              <td>{row.samples}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <label>
        {t('explore.metricCardinality.compare')}
        <select value={selected} onChange={e => setSelection(Number(e.target.value))}>
          {buckets.slice(1).map((row, i) => (
            <option key={row.start} value={i + 1}>
              {times[i + 1]}
            </option>
          ))}
        </select>
      </label>
      <TagComparison before={buckets[selected - 1]!} after={buckets[selected]!} />
    </>
  );
}

function TagComparison({ before, after }: { before: CardinalityBucket; after: CardinalityBucket }) {
  const { t, i18n } = useTranslation();
  const change = after.series - before.series;
  const signed = new Intl.NumberFormat(i18n.language, { signDisplay: 'exceptZero' });
  const percent = new Intl.NumberFormat(i18n.language, {
    style: 'percent',
    signDisplay: 'exceptZero',
    maximumFractionDigits: 1
  });
  const tags = tagChanges(before, after);
  return (
    <>
      <p>
        {t('explore.metricCardinality.change', { delta: signed.format(change) })}
        {before.series > 0 && ' (' + percent.format(change / before.series) + ')'}
      </p>
      {change > 0 && tags.every(row => row.change <= 0) && <p>{t('explore.metricCardinality.combinations')}</p>}
      {tags.length > 0 && (
        <table className={styles.cardinality}>
          <caption>{t('explore.metricCardinality.values')}</caption>
          <thead>
            <tr>
              {(['tag', 'previous', 'selected', 'delta'] as const).map(key => (
                <th key={key} scope="col">
                  {t('explore.metricCardinality.' + key)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {tags.map(row => (
              <tr key={row.tag}>
                <th scope="row">{row.tag}</th>
                <td>{row.previous}</td>
                <td>{row.current}</td>
                <td>{signed.format(row.change)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
