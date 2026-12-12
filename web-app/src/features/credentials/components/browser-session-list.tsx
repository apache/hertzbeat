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
import { useId } from 'react';
import { Button, List, Popconfirm, Tag } from 'antd';
import { useTranslation } from 'react-i18next';
import { sessionStatus, type BrowserSession } from '../model/browser-session-contract';
import styles from './browser-session-list.module.css';

type Actions = {
  busy: boolean;
  open: (id: string) => Promise<void>;
  revoke: (id: string) => Promise<void>;
};

export function BrowserSessionList({
  items,
  loading,
  ...actions
}: Actions & { items: BrowserSession[]; loading: boolean }) {
  const { t, i18n } = useTranslation();
  const formatter = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' });
  return (
    <List<BrowserSession>
      className={styles.catalog!}
      rowKey="id"
      loading={loading}
      dataSource={items}
      locale={{ emptyText: t('sessions.empty') }}
      renderItem={row => <SessionItem row={row} formatter={formatter} {...actions} />}
    />
  );
}

function SessionDate({ value, formatter }: { value: BrowserSession['checkedAt']; formatter: Intl.DateTimeFormat }) {
  return value ? <time dateTime={new Date(value).toISOString()}>{formatter.format(value)}</time> : <>—</>;
}

function SessionItem({
  row,
  formatter,
  busy,
  open,
  revoke
}: Actions & { row: BrowserSession; formatter: Intl.DateTimeFormat }) {
  const { t } = useTranslation();
  const heading = useId();
  const status = sessionStatus(row);
  const disabled = busy || row.status === 'REVOKED';
  return (
    <List.Item aria-labelledby={heading}>
      <div className={styles.entry}>
        <div>
          <div className={styles.heading}>
            <h3 id={heading}>{row.name}</h3>
            <Tag color={status === 'READY' ? 'green' : status === 'AUTH_REQUIRED' ? 'orange' : 'default'}>
              {t(`sessions.status.${status}`)}
            </Tag>
          </div>
          <span className={styles.origin}>{row.targetOrigin}</span>
        </div>
        <dl className={styles.dates}>
          <div>
            <dt>{t('sessions.checked')}</dt>
            <dd>
              <SessionDate value={row.checkedAt} formatter={formatter} />
            </dd>
          </div>
          <div>
            <dt>{t('sessions.until')}</dt>
            <dd>
              <SessionDate value={row.validUntil} formatter={formatter} />
            </dd>
          </div>
        </dl>
        <div className={styles.actions} role="group" aria-label={t('common.actions')} data-hb-row-actions>
          <Button disabled={disabled} onClick={() => void open(row.id)}>
            {t('sessions.renew')}
          </Button>
          <Popconfirm disabled={disabled} title={t('sessions.revokeConfirm')} onConfirm={() => void revoke(row.id)}>
            <Button danger disabled={disabled}>
              {t('credentials.revoke')}
            </Button>
          </Popconfirm>
        </div>
      </div>
    </List.Item>
  );
}
