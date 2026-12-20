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
import { formatShortLocalTime } from '@/shared/time/format-local-time';
import type { ArchivePolicy, ArchiveRule } from '../model/log-archive-policy';
import styles from './log-archives.module.css';

export function ArchiveDeliveries({ policy }: { policy: ArchivePolicy['policy'] }) {
  const { t } = useTranslation();
  if (!policy.rules.length) return <p>{t('logArchives.empty')}</p>;
  return (
    <div className={styles.scroll}>
      <table className={styles.table} aria-label={t('logArchives.title')}>
        <thead>
          <tr>
            {['name', 'filter', 'delivery', 'lastSuccess'].map(key => (
              <th key={key} scope="col">
                {t('logArchives.' + key)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {policy.rules.map(rule => (
            <DeliveryRow key={rule.name} rule={rule} attempt={policy.deliveries[rule.name]} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function DeliveryRow({
  rule,
  attempt
}: {
  rule: ArchiveRule;
  attempt: ArchivePolicy['policy']['deliveries'][string] | undefined;
}) {
  const { t } = useTranslation();
  return (
    <tr>
      <th scope="row">{rule.name}</th>
      <td>
        <code>{rule.query}</code>
      </td>
      <td>
        {t('logArchives.' + (attempt?.state ?? 'unknown'))}
        {attempt?.reason && (
          <div>
            <code>{attempt.reason}</code>
          </div>
        )}
        {attempt?.attemptedAt != null && (
          <details>
            <summary>{t('logArchives.details')}</summary>
            <time dateTime={new Date(attempt.attemptedAt).toISOString()}>
              {formatShortLocalTime(attempt.attemptedAt, { date: true })}
            </time>
            {attempt.objectKey && (
              <div>
                <code>{attempt.objectKey}</code>
              </div>
            )}
          </details>
        )}
      </td>
      <td>
        {attempt?.lastSuccessAt != null ? (
          <time dateTime={new Date(attempt.lastSuccessAt).toISOString()}>
            {formatShortLocalTime(attempt.lastSuccessAt, { date: true })}
          </time>
        ) : (
          '—'
        )}
      </td>
    </tr>
  );
}
