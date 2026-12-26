/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License.  You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { PushpinFilled, SearchOutlined } from '@ant-design/icons';
import { Input } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { groupMetricSessions, type MetricSessionEntry as Row } from '../model/metric-session-entry';
import styles from './metric-session-workspace.module.css';
import { MetricSessionMenu } from './metric-session-menu';

type Props = {
  current: string | undefined;
  togglePin: (id: string) => void;
  rename: (id: string, name: string) => void;
  entries: Row[];
  open: (row: Row) => void;
  duplicate: (row: Row) => void;
  remove: (row: Row) => void;
};

export function MetricSessionList({ entries, ...props }: Props) {
  const { t, i18n } = useTranslation();
  const [search, setSearch] = useState('');
  const term = search.trim().toLowerCase();
  const matches = entries.filter(entry =>
    [entry.label, entry.queryLabel].some(name => name.toLowerCase().includes(term))
  );
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <>
      <Input
        allowClear
        prefix={<SearchOutlined />}
        aria-label={t('explore.desk.searchSessions')}
        placeholder={t('explore.desk.searchSessions')}
        value={search}
        onChange={e => setSearch(e.target.value)}
      />
      {groupMetricSessions(matches, now).map(({ key, rows }) => (
        <section key={key}>
          <h4>
            {typeof key === 'number'
              ? new Intl.DateTimeFormat(i18n.language, { year: 'numeric', month: 'long' }).format(key)
              : t(`explore.desk.${key}`)}
          </h4>
          {rows.map(row => (
            <SessionRow key={row.id} row={row} now={now} {...props} />
          ))}
        </section>
      ))}
      {search && !matches.length && <span className={styles.empty}>{t('explore.desk.noSessionsFound')}</span>}
    </>
  );
}

function SessionRow({
  row,
  now,
  current,
  open,
  duplicate,
  remove,
  togglePin,
  rename
}: Omit<Props, 'entries'> & { row: Row; now: number }) {
  const { i18n } = useTranslation();
  const [editing, setEditing] = useState(false);
  const menu = useRef<HTMLButtonElement>(null);
  function finish(name?: string) {
    if (name !== undefined) rename(row.id, name);
    setEditing(false);
    requestAnimationFrame(() => menu.current?.focus());
  }
  const title = row.label === row.queryLabel ? row.label : [row.label, row.queryLabel].join('\n');
  return (
    <div className={styles.entry} data-current={current === row.id}>
      {editing ? (
        <SessionRename name={row.label} finish={finish} blur={() => setEditing(false)} />
      ) : (
        <>
          <button
            type="button"
            className={styles.name}
            title={title}
            aria-current={current === row.id || undefined}
            onClick={() => open(row)}
          >
            {row.pinned && <PushpinFilled aria-hidden />}
            <span>{row.label}</span>
          </button>
          <span className={styles.entryTail}>
            {row.lastUsed !== undefined && <SessionAge value={row.lastUsed} now={now} locale={i18n.language} />}
            <MetricSessionMenu
              row={row}
              menu={menu}
              edit={() => setEditing(true)}
              pin={() => togglePin(row.id)}
              duplicate={() => duplicate(row)}
              remove={() => remove(row)}
            />
          </span>
        </>
      )}
    </div>
  );
}

function SessionRename({ name, finish, blur }: { name: string; finish: (name?: string) => void; blur: () => void }) {
  const { t } = useTranslation();
  return (
    <Input
      className={styles.rename}
      autoFocus
      maxLength={255}
      defaultValue={name}
      aria-label={t('explore.desk.sessionName')}
      onFocus={event => event.currentTarget.select()}
      onBlur={blur}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'Escape') finish();
        if (event.key === 'Enter') {
          event.preventDefault();
          finish(event.currentTarget.value);
        }
      }}
    />
  );
}

function SessionAge({ value, now, locale }: { value: number; now: number; locale: string }) {
  const minutes = Math.max(0, Math.floor((now - value) / 60_000));
  const unit = minutes < 60 ? 'minute' : minutes < 1440 ? 'hour' : 'day';
  const quantity = unit === 'minute' ? minutes : Math.floor(minutes / (unit === 'hour' ? 60 : 1440));
  const date = new Date(value);
  return (
    <time dateTime={date.toISOString()} title={date.toLocaleString(locale)}>
      {minutes === 0
        ? new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(0, 'second')
        : new Intl.NumberFormat(locale, { style: 'unit', unitDisplay: 'narrow', unit }).format(quantity)}
    </time>
  );
}
