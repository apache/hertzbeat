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
import { queryActivityOptions, type QueryActivity } from '../model/explore-metric-inventory';

import styles from './metric-query-activity.module.css';

type Props = {
  value: QueryActivity;
  change: (next: QueryActivity) => void;
  unavailable?: boolean;
  since: number | null | undefined;
};

export function MetricQueryActivity({ value, change, since, unavailable }: Props) {
  const { t } = useTranslation();
  return (
    <>
      <label className={styles.filter}>
        {t('explore.metricInventory.queryActivity')}{' '}
        <select value={value} onChange={event => change(queryActivityOptions[event.target.selectedIndex]!)}>
          {queryActivityOptions.map(days => (
            <option key={days} value={days}>
              {days === 'all'
                ? t('explore.metricInventory.allMetrics')
                : t('explore.metricInventory.unqueriedDays', { days })}
            </option>
          ))}
        </select>
      </label>
      {unavailable && (
        <p className={styles.context} role="status">
          {t('explore.metricInventory.activityUnavailable')}
        </p>
      )}
      {!unavailable && since !== undefined && (
        <p className={styles.context}>
          {since === null
            ? t('explore.metricInventory.noHistory')
            : t('explore.metricInventory.activitySince', { time: new Date(since).toISOString() })}
        </p>
      )}
    </>
  );
}
