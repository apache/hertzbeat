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

import type { TFunction } from 'i18next';
import type { ExternalLogResult } from '../model/federated-log';
import styles from './federated-log-search.module.css';

export function FederatedLogRecords({ result, t }: { result: ExternalLogResult; t: TFunction }) {
  return (
    <>
      <p role="status">
        {t('logFederation.counts', {
          records: result.records.length,
          deliveries: result.deliveries,
          conflicts: result.conflictingIdentities
        })}
      </p>
      <div className={styles.records}>
        <table aria-label={t('logFederation.records')}>
          <thead>
            <tr>
              <th scope="col">{t('logFederation.record')}</th>
              <th scope="col">{t('logFederation.time')}</th>
              <th scope="col">{t('logFederation.service')}</th>
              <th scope="col">{t('logFederation.status')}</th>
              <th scope="col">{t('logFederation.sources')}</th>
            </tr>
          </thead>
          <tbody>
            {result.records.map((row, index) => (
              <tr key={index}>
                <td>
                  <details>
                    <summary>
                      {row.domain} / {row.uid}
                    </summary>
                    <pre>{row.raw}</pre>
                  </details>
                  {row.conflict && <strong>{t('logFederation.conflict')}</strong>}
                </td>
                <td>{row.timeNs}</td>
                <td>{row.service}</td>
                <td>{row.status}</td>
                <td>
                  {Object.entries(row.sources)
                    .sort(([a], [b]) => a.localeCompare(b))
                    .map(([id, n]) => id + ' × ' + n)
                    .join(', ')}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
