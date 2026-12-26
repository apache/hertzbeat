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

import { Button } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { archiveSearchPath } from '@/shared/settings/settings-routes';
import { useArchiveViews } from '../controller/use-archive-history';
import type { ArchiveSummary } from '../model/archive-history';
import { archiveHistoryError } from '../model/archive-history-feedback';
import styles from '../components/archive-history.module.css';

export function ArchiveViewList({ workspace, reader }: { workspace: string; reader: string }) {
  const { t } = useTranslation();
  const [page, setPage] = useState(0);
  const list = useArchiveViews(workspace, reader, page);
  return (
    <section className={styles.section}>
      <h2>{t('archiveHistory.views')}</h2>
      {list.isPending && <p>{t('common.loading')}</p>}
      {list.error && (
        <p role="alert">
          {t(archiveHistoryError(list.error))}{' '}
          <Button onClick={() => void list.refetch()}>{t('common.refresh')}</Button>
        </p>
      )}
      {list.data &&
        (!list.data.items.length ? <p>{t('archiveHistory.noViews')}</p> : <HistoryTable items={list.data.items} />)}
      {(page > 0 || list.data?.more) && (
        <div className={styles.actions}>
          <Button disabled={page === 0} onClick={() => setPage(page - 1)}>
            {t('archiveHistory.previous')}
          </Button>
          <Button disabled={!list.data?.more} onClick={() => setPage(page + 1)}>
            {t('archiveHistory.next')}
          </Button>
        </div>
      )}
    </section>
  );
}

function HistoryTable({ items }: { items: ArchiveSummary[] }) {
  const { t } = useTranslation();
  return (
    <div className={styles.scroll}>
      <table className={styles.table} aria-label={t('archiveHistory.views')}>
        <thead>
          <tr>
            {[
              'archiveHistory.name',
              'logArchives.name',
              'logArchives.filter',
              'archiveHistory.matches',
              'archiveHistory.expires'
            ].map(key => (
              <th key={key}>{t(key)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {items.map(view => (
            <tr key={view.id}>
              <th scope="row">
                <Link to={archiveSearchPath({ view: view.id })}>
                  {view.name ?? new Date(view.createdAt).toISOString()}
                </Link>
              </th>
              <td>{view.source.archive}</td>
              <td>
                <code>{view.source.query}</code>
              </td>
              <td>{view.matches}</td>
              <td>{new Date(view.expiresAt).toISOString()}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
