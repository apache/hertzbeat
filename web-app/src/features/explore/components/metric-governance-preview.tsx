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
import type { Capability, GovernancePreview } from '../model/metric-governance';
import styles from './metric-inventory-table.module.css';

export function MetricGovernancePreview({
  data,
  kind,
  restoring
}: {
  data: GovernancePreview;
  kind: Capability;
  restoring: boolean;
}) {
  const { t } = useTranslation();
  if (data.state !== 'ready')
    return (
      <p role="status">{t('explore.governance.' + (restoring && data.state === 'empty' ? 'noSaved' : data.state))}</p>
    );
  const label = (setting: string | null) =>
    setting === null ? '—' : t('explore.governance.' + (setting === 'inherit' ? kind + 'Default' : setting));
  return (
    <>
      <table className={styles.cardinality}>
        <caption>{t('explore.governance.members', { eligible: data.rows.length, matched: data.matched })}</caption>
        <thead>
          <tr>
            {['metric', 'current', 'previous', 'proposed'].map(key => (
              <th key={key} scope="col">
                {t('explore.governance.' + key)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.rows.map(row => (
            <tr key={row.key}>
              <th scope="row">
                {row.metric}
                {data.rows.some(other => other.metric === row.metric && other.key !== row.key) && (
                  <small> ({row.key})</small>
                )}
              </th>
              <td>{label(row.current)}</td>
              <td>{label(row.previous)}</td>
              <td>{label(row.proposed)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!data.applicable && <p role="status">{t('explore.governance.noChange')}</p>}
    </>
  );
}
