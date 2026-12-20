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

import { Button, Input } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ArchiveView } from '../model/archive-history';
import styles from './archive-history.module.css';

const pageSize = 25;
export function ArchiveViewRecords({ view }: { view: ArchiveView }) {
  const { t } = useTranslation();
  const [filter, setFilter] = useState('');
  const [page, setPage] = useState(0);
  const selected = filter
    ? view.records.filter(
        item => item.snapshot.toLowerCase().includes(filter.toLowerCase()) || item.objectKey.includes(filter)
      )
    : view.records;
  const start = page * pageSize;
  return (
    <section className={styles.section}>
      <h2>
        {t('archiveHistory.matches')} ({view.info.matches})
      </h2>
      {view.info.matches > 0 && (
        <label className={styles.find}>
          {t('archiveHistory.find')}
          <Input
            value={filter}
            onChange={e => {
              setFilter(e.target.value);
              setPage(0);
            }}
          />
        </label>
      )}
      {selected.length === 0 ? (
        <p>{t('archiveHistory.empty')}</p>
      ) : (
        <RecordsTable rows={selected.slice(start, start + pageSize)} start={start} />
      )}
      {selected.length > pageSize && (
        <div className={styles.actions}>
          <Button disabled={page === 0} onClick={() => setPage(page - 1)}>
            {t('archiveHistory.previous')}
          </Button>
          <span>
            {start + 1}–{Math.min(start + pageSize, selected.length)} / {selected.length}
          </span>
          <Button disabled={start + pageSize >= selected.length} onClick={() => setPage(page + 1)}>
            {t('archiveHistory.next')}
          </Button>
        </div>
      )}
    </section>
  );
}

function RecordsTable({ rows, start }: { rows: ArchiveView['records']; start: number }) {
  const { t } = useTranslation();
  return (
    <div className={styles.scroll}>
      <table className={styles.table} aria-label={t('archiveHistory.matches')}>
        <thead>
          <tr>
            {[
              'archiveHistory.eventNs',
              'archiveHistory.service',
              'archiveHistory.severity',
              'archiveHistory.record'
            ].map(key => (
              <th key={key}>{t(key)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={row.objectKey + '/' + row.uid + '/' + (i + start)}>
              <td>{row.timeNs !== '0' ? row.timeNs : '—'}</td>
              <td>{row.service || '—'}</td>
              <td>{row.severity || '—'}</td>
              <td>
                <details>
                  <summary>{row.uid || t('archiveHistory.record')}</summary>
                  <code>{row.objectKey}</code>
                  <pre>{row.snapshot}</pre>
                </details>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
