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
import { useTranslation } from 'react-i18next';
import { useArchiveSearchForm } from '../controller/use-archive-history';
import type { ArchiveView } from '../model/archive-history';
import { archiveHistoryError } from '../model/archive-history-feedback';
import styles from '../components/archive-history.module.css';

type Props = {
  workspace: string;
  reader: string;
  archives: string[];
  start: string | null;
  end: string | null;
  onOpen: (view: ArchiveView) => void;
};

export function ArchiveSearchForm({ workspace, reader, archives, start, end, onOpen }: Props) {
  const { t } = useTranslation();
  const form = useArchiveSearchForm(workspace, reader, archives[0] ?? '', start, end, onOpen);
  const { busy } = form;
  return (
    <form
      onSubmit={e => {
        e.preventDefault();
        form.estimate();
      }}
    >
      <SearchFields form={form} archives={archives} />
      <div className={styles.actions}>
        <Button htmlType="submit" disabled={!form.valid || busy} loading={form.estimating}>
          {t('archiveHistory.estimate')}
        </Button>
        {form.scan && (
          <>
            <span role="status">{t('archiveHistory.scanSize', form.scan)}</span>
            <Button type="primary" disabled={busy} loading={form.searching} onClick={form.search}>
              {t('archiveHistory.run')}
            </Button>
          </>
        )}
      </div>
      {form.error && <p role="alert">{t(archiveHistoryError(form.error))}</p>}
    </form>
  );
}

function SearchFields({ form, archives }: { form: ReturnType<typeof useArchiveSearchForm>; archives: string[] }) {
  const { t } = useTranslation();
  const { draft, busy } = form;
  return (
    <fieldset disabled={busy} className={styles.criteria}>
      <label>
        {t('logArchives.name')}
        <Input
          list="archive-rule-names"
          value={draft.archive}
          required
          maxLength={48}
          onChange={e => form.update('archive', e.target.value)}
        />
      </label>
      <datalist id="archive-rule-names">
        {archives.map(name => (
          <option key={name} value={name} />
        ))}
      </datalist>
      <label>
        {t('logArchives.filter')}
        <Input value={draft.filter} required maxLength={1024} onChange={e => form.update('filter', e.target.value)} />
      </label>
      <label>
        {t('archiveHistory.from')}
        <Input
          type="datetime-local"
          step="0.001"
          value={draft.from}
          required
          onChange={e => form.update('from', e.target.value)}
        />
      </label>
      <label>
        {t('archiveHistory.to')}
        <Input
          type="datetime-local"
          step="0.001"
          value={draft.to}
          required
          onChange={e => form.update('to', e.target.value)}
        />
      </label>
    </fieldset>
  );
}
