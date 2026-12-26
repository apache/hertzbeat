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

import { Button } from 'antd';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { issueTitle, formatIssueTime, type LogIssue } from '../model/log-error-issues';
import styles from './log-issues.module.css';

export function LogIssueDisclosure({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <details className={styles.region} onToggle={event => setOpen(event.currentTarget.open)}>
      <summary>{t('explore.logIssues.title')}</summary>
      {open && children}
    </details>
  );
}

type Props = { items: LogIssue[]; zone: string | undefined; select: (issue: LogIssue, trigger: HTMLElement) => void };
export function LogIssueTable({ items, zone, select }: Props) {
  const { t } = useTranslation();
  return (
    <div className={styles.scroll}>
      <table className={styles.table}>
        <thead>
          <tr>
            {['issue', 'occurrences', 'users', 'sessions', 'first', 'last'].map(k => (
              <th key={k}>{t('explore.logIssues.' + k)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {items.map(item => (
            <IssueRow key={item.id} item={item} zone={zone} select={trigger => select(item, trigger)} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function IssueRow({
  item,
  zone,
  select
}: {
  item: LogIssue;
  zone: string | undefined;
  select: (trigger: HTMLElement) => void;
}) {
  const { t } = useTranslation();
  const impact = (v: LogIssue['users']) =>
    v.unidentified ? t('explore.logIssues.partial', { known: v.unique, missing: v.unidentified }) : String(v.unique);
  return (
    <tr>
      <td>
        <Button type="link" onClick={e => select(e.currentTarget)}>
          {issueTitle(item)}
        </Button>
        <small>
          {[
            item.service,
            item.type,
            item.status ? t('explore.logIssues.lifecycle.' + item.status) : null,
            item.owner,
            item.frame,
            item.explicitFingerprint !== null
              ? t('explore.logIssues.custom') + ' ' + JSON.stringify(item.explicitFingerprint)
              : null
          ]
            .filter(Boolean)
            .join(' · ')}
        </small>
      </td>
      <td>{item.occurrences}</td>
      <td>{impact(item.users)}</td>
      <td>{impact(item.sessions)}</td>
      <td title={item.firstNs ?? undefined}>{item.firstNs ? formatIssueTime(item.firstNs, zone) : '—'}</td>
      <td title={item.lastNs ?? undefined}>{item.lastNs ? formatIssueTime(item.lastNs, zone) : '—'}</td>
    </tr>
  );
}
