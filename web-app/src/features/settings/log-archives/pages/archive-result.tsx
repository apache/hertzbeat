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
import { useArchiveResult, useRetainArchiveView } from '../controller/use-archive-history';
import { archiveHistoryError } from '../model/archive-history-feedback';
import { ArchiveViewRecords } from '../components/archive-view-records';
import styles from '../components/archive-history.module.css';

export function ArchiveResult({ workspace, reader, id }: { workspace: string; reader: string; id: string }) {
  const { t } = useTranslation();
  const result = useArchiveResult(workspace, reader, id);
  if (result.error)
    return (
      <p role="alert">
        {t(archiveHistoryError(result.error))}{' '}
        <Button onClick={() => void result.refetch()}>{t('common.refresh')}</Button>
      </p>
    );
  const view = result.data;
  if (!view) return <p>{t('common.loading')}</p>;
  const { info } = view;
  return (
    <>
      <h2>{info.name ?? t('archiveHistory.temporary')}</h2>
      <dl className={styles.metadata}>
        <dt>{t('logArchives.name')}</dt>
        <dd>{info.source.archive}</dd>
        <dt>{t('logArchives.filter')}</dt>
        <dd>
          <code>{info.source.query}</code>
        </dd>
        <dt>{t('archiveHistory.window')}</dt>
        <dd>
          {new Date(info.source.start).toISOString()} – {new Date(info.source.end).toISOString()}
        </dd>
        <dt>{t('archiveHistory.expires')}</dt>
        <dd>{new Date(info.expiresAt).toISOString()}</dd>
      </dl>
      {!info.name && <RetainView workspace={workspace} reader={reader} id={id} />}
      <ArchiveViewRecords view={view} />
    </>
  );
}

function RetainView({ workspace, reader, id }: { workspace: string; reader: string; id: string }) {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [days, setDays] = useState('7');
  const number = Number(days);
  const valid = name.trim() !== '' && Number.isInteger(number) && number >= 1 && number <= 30;
  const retain = useRetainArchiveView(workspace, reader, id);
  return (
    <form
      className={styles.retain}
      onSubmit={e => {
        e.preventDefault();
        if (valid && !retain.isPending) retain.mutate({ name: name.trim(), days: number });
      }}
    >
      <label>
        {t('archiveHistory.name')}
        <Input
          value={name}
          required
          maxLength={100}
          disabled={retain.isPending}
          onChange={e => setName(e.target.value)}
        />
      </label>
      <label>
        {t('archiveHistory.days')}
        <Input
          type="number"
          min={1}
          max={30}
          step={1}
          required
          value={days}
          disabled={retain.isPending}
          onChange={e => setDays(e.target.value)}
        />
      </label>
      <Button htmlType="submit" type="primary" disabled={!valid || retain.isPending} loading={retain.isPending}>
        {t('archiveHistory.retain')}
      </Button>
      {retain.error && <p role="alert">{t(archiveHistoryError(retain.error))}</p>}
    </form>
  );
}
