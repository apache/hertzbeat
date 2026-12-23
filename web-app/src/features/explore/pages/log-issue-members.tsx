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
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import {
  issueTitle,
  formatIssueTime,
  type IssueFilters,
  type LogIssue,
  type IssueSample
} from '../model/log-error-issues';
import { useLogIssueMembers } from '../controller/use-log-error-issues';
import type { IssueRequest } from '../controller/log-issue-request';
import { buildExplorePath } from '../model/explore-url-model';
import type { LogExploreQuery } from '../model/explore-query';
import { PatternPager } from '../components/log-pattern-controls';
import { TransactionRailFrame } from '../components/explore-log-transaction-frame';
import styles from '../components/log-issues.module.css';

import { LogIssueSuspect } from './log-issue-suspect';
import { LogIssueTriage } from './log-issue-triage';

export function LogIssueMembers({
  issue,
  request,
  filters,
  query,
  close
}: {
  issue: LogIssue;
  request: IssueRequest;
  filters: IssueFilters;
  query: LogExploreQuery;
  close: () => void;
}) {
  const { t } = useTranslation();
  const [page, setPage] = useState(0);
  const read = useLogIssueMembers(request, filters, page, issue.id);
  const data = read.data;
  return (
    <TransactionRailFrame label={t('explore.logIssues.samples')} onClose={close}>
      <header>
        <h2>{issueTitle(issue)}</h2>
        <Button onClick={close}>{t('common.close')}</Button>
      </header>
      <p>
        {t('explore.logIssues.issueId')} <code>{issue.id}</code>
      </p>
      {issue.frame && <p>{issue.frame}</p>}
      {issue.explicitFingerprint !== null && (
        <p>
          {t('explore.logIssues.custom')} <code>{JSON.stringify(issue.explicitFingerprint)}</code>
        </p>
      )}
      <LogIssueSuspect id={issue.id} request={request} query={query} />
      <LogIssueTriage id={issue.id} request={request} zone={query.timeZone} />
      {read.isError && (
        <p role="status">
          {t('explore.logIssues.failed')} <Button onClick={() => void read.refetch()}>{t('common.retry')}</Button>
        </p>
      )}
      {read.isFetching && <p role="status">{t('common.loading')}</p>}
      {!read.isFetching &&
        !read.isError &&
        data &&
        (data.state === 'ready' ? (
          <>
            <p>{t('explore.logIssues.sampleCount', { count: data.occurrences })}</p>
            <MemberList rows={data.items} {...{ query, issue }} />
            <PatternPager page={page} size={5} total={data.occurrences} onPage={setPage} t={t} />
          </>
        ) : (
          <p role="status">{t(data.state === 'missing' ? 'explore.logIssues.missing' : 'explore.logIssues.budget')}</p>
        ))}
    </TransactionRailFrame>
  );
}

function MemberList({ rows, query, issue }: { rows: IssueSample[]; query: LogExploreQuery; issue: LogIssue }) {
  const { t } = useTranslation();
  return (
    <ul className={styles.members}>
      {rows.map((row, index) => (
        <li key={index}>
          <span>
            {formatIssueTime(row.nanos, query.timeZone)} · {row.release || '—'} ·{' '}
            {row.message || issue.type || issue.service}
          </span>{' '}
          {row.destination === 'ready' && row.uid ? (
            <Link to={samplePath(row, query)}>{row.uid}</Link>
          ) : (
            <span>
              {t(row.destination === 'unavailable' ? 'explore.logIssues.failed' : 'explore.logIssues.unresolved')}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

function samplePath(row: IssueSample, query: LogExploreQuery) {
  const start = Number(BigInt(row.nanos) / 1_000_000n);
  return buildExplorePath({
    signal: 'logs',
    timeRange: query.timeRange,
    start,
    end: start + 1,
    source: query.source,
    timeZone: query.timeZone,
    logRecordUid: row.uid ?? undefined,
    returnTo: buildExplorePath(query)
  });
}
