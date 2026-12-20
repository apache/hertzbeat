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

import { Fragment } from 'react';
import { useTranslation } from 'react-i18next';
import type { TagEstimate, TagPolicy } from '../model/metric-tag-policy';
import styles from './metric-inventory-table.module.css';

type Row = TagEstimate['rows'][number];

function queryable(row: Row, policy: TagPolicy) {
  return row.measured.reportedTags.filter(
    key =>
      !row.editableTags.includes(key) ||
      policy.mode === 'all' ||
      (policy.mode === 'include') === policy.tags.includes(key)
  );
}

export function MetricTagEstimateTable({ estimate, preview }: { estimate: TagEstimate; preview: boolean }) {
  const { t } = useTranslation();
  return (
    <table className={styles.cardinality}>
      <caption>{t('explore.tagPolicy.population')}</caption>
      <thead>
        <tr>
          {['metric', 'samples', 'reported', 'current', 'proposed'].map(key => (
            <th key={key} scope="col">
              {t('explore.tagPolicy.' + key)}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {estimate.rows.map(row => (
          <Fragment key={row.metric}>
            <tr>
              <th scope="row">{row.metric}</th>
              <td>{row.measured.samples ?? '—'}</td>
              <td>{row.measured.reported ?? '—'}</td>
              <td>{row.measured.current ?? '—'}</td>
              <td>{preview ? (row.measured.proposed ?? '—') : '—'}</td>
            </tr>
            <tr>
              <td colSpan={5} className={styles.tagEvidence}>
                {row.measured.state !== 'ready' && <p>{t('explore.tagPolicy.' + row.measured.state)}</p>}
                <details>
                  <summary>{t('explore.tagPolicy.dimensions', { metric: row.metric })}</summary>
                  <dl>
                    <dt>{t('explore.tagPolicy.active')}</dt>
                    <dd>
                      {t('explore.tagPolicy.' + row.policy.mode)} {row.policy.tags.join(', ')}
                    </dd>
                    <dt>{t('explore.tagPolicy.inputTags')}</dt>
                    <dd>{row.measured.reportedTags.join(', ') || '—'}</dd>
                    <dt>{t('explore.tagPolicy.queryable')}</dt>
                    <dd>{queryable(row, row.policy).join(', ') || '—'}</dd>
                    {preview && (
                      <>
                        <dt>{t('explore.tagPolicy.proposedTags')}</dt>
                        <dd>{queryable(row, row.proposed).join(', ') || '—'}</dd>
                      </>
                    )}
                  </dl>
                </details>
              </td>
            </tr>
          </Fragment>
        ))}
      </tbody>
    </table>
  );
}
