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

import { Button, Checkbox, Input } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { formatShortLocalTimeRange } from '@/shared/time/format-local-time';
import { logFindingPath, type ListedLogFinding, type PersonalLogFinding } from '../model/log-finding';
import { findingError, type usePersonalLogFindings } from '../controller/use-log-findings';
import styles from './log-finding-panel.module.css';

type RowProps = {
  item: ListedLogFinding;
  selected: boolean;
  select: (checked: boolean, updated?: PersonalLogFinding) => void;
  store: ReturnType<typeof usePersonalLogFindings>;
  close: () => void;
};

export function FindingRow(props: RowProps) {
  const { t } = useTranslation();
  const { item } = props;
  if (item.cell) return <AvailableFindingRow {...props} item={item} />;
  return (
    <li>
      <strong>{item.title}</strong>
      <p>{t('exploreFinding.unavailable')}</p>
      <RemoveFinding {...props} />
    </li>
  );
}

function RemoveFinding({ item: { key, revision }, store, select }: Pick<RowProps, 'item' | 'store' | 'select'>) {
  const { t } = useTranslation();
  return (
    <Button
      type="link"
      size="small"
      disabled={store.remove.isPending}
      onClick={() => store.remove.mutate({ key, revision }, { onSuccess: () => select(false) })}
    >
      {t('common.delete')}
    </Button>
  );
}

function AvailableFindingRow({ item, selected, select, store, close }: RowProps & { item: PersonalLogFinding }) {
  const { t, i18n } = useTranslation();
  const [editing, setEditing] = useState(false);
  const { cell } = item;
  const range = formatShortLocalTimeRange(cell.query.start, cell.query.end, {
    date: true,
    locale: i18n.language,
    timeZone: cell.query.timeZone
  });
  const saved = (updated: PersonalLogFinding) => {
    if (selected) select(true, updated);
    setEditing(false);
  };
  return (
    <li>
      <Checkbox checked={selected} onChange={event => select(event.target.checked)}>
        {cell.title}
      </Checkbox>
      <p>
        <span title={cell.query.timeZone}>{range}</span> ·{' '}
        {t(cell.query.source === 'self' ? 'exploreSource.self' : 'exploreSource.external')}
      </p>
      {cell.record && <code>{cell.record.logRecordUid}</code>}
      {cell.excerpt && <blockquote>{cell.excerpt}</blockquote>}
      {cell.note && !editing && <p>{cell.note}</p>}
      {editing ? (
        <FindingEditor item={item} save={store.save} onSave={saved} onCancel={() => setEditing(false)} />
      ) : (
        <div className={styles.actions}>
          <Link onClick={close} to={logFindingPath(cell)}>
            {t(cell.record ? 'exploreFinding.openLog' : 'exploreFinding.openLogQuery')}
          </Link>
          <Button type="link" size="small" onClick={() => setEditing(true)}>
            {t('common.edit')}
          </Button>
          <RemoveFinding {...{ item, select, store }} />
        </div>
      )}
    </li>
  );
}

function FindingEditor({
  item,
  save,
  onSave,
  onCancel
}: {
  item: PersonalLogFinding;
  save: RowProps['store']['save'];
  onSave: (updated: PersonalLogFinding) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(() => ({
    title: item.cell.title,
    note: item.cell.note ?? '',
    revision: item.revision
  }));
  const submit = () =>
    save.mutate(
      { key: item.key, revision: draft.revision, cell: { ...item.cell, title: draft.title.trim(), note: draft.note } },
      { onSuccess: onSave }
    );
  return (
    <div className={styles.edit}>
      <Input
        aria-label={t('exploreFinding.name')}
        maxLength={120}
        value={draft.title}
        onChange={e => setDraft({ ...draft, title: e.target.value })}
      />
      <Input.TextArea
        aria-label={t('exploreFinding.note')}
        maxLength={8000}
        value={draft.note}
        onChange={e => setDraft({ ...draft, note: e.target.value })}
      />
      <div className={styles.actions}>
        <Button onClick={onCancel}>{t('common.cancel')}</Button>
        <Button disabled={!draft.title.trim() || save.isPending} onClick={submit}>
          {t('common.save')}
        </Button>
      </div>
      {save.isError && <p role="alert">{t(findingError(save.error))}</p>}
    </div>
  );
}
