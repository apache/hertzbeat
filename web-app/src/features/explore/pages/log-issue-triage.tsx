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

import { Button, Select } from 'antd';
import { useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useLogIssueLifecycle } from '../controller/use-log-error-issues';
import type { IssueRequest } from '../controller/log-issue-request';
import { formatIssueTime, type IssueAction, type IssueTimeline } from '../model/log-error-issues';
import { PatternPager } from '../components/log-pattern-controls';
import styles from '../components/log-issues.module.css';

type Props = { id: string; request: IssueRequest; zone: string | undefined };
export function LogIssueTriage({ id, request, zone }: Props) {
  const { t } = useTranslation();
  const [page, setPage] = useState(0);
  const { read, edit, conflict } = useLogIssueLifecycle(request, id, page);
  const data = read.data;
  if (read.isError)
    return (
      <p role="status">
        {t('explore.logIssues.lifecycle.unavailable')}{' '}
        <Button onClick={() => void read.refetch()}>{t('common.retry')}</Button>
      </p>
    );
  if (!data) return <p role="status">{t('common.loading')}</p>;
  const { revision } = data.timeline;
  const submit = (action: IssueAction) => edit.mutate({ revision, action }, { onSuccess: () => setPage(0) });
  return (
    <section aria-label={t('explore.logIssues.lifecycle.triage')}>
      <TriageControls
        timeline={data.timeline}
        editable={data.editable}
        busy={edit.isPending || read.isFetching}
        username={request.actor.username}
        submit={submit}
      />
      {edit.isError && (
        <p role="alert">
          {t(conflict ? 'explore.logIssues.lifecycle.conflict' : 'explore.logIssues.lifecycle.saveFailed')}
        </p>
      )}
      <IssueHistory timeline={data.timeline} zone={zone} page={page} setPage={setPage} />
    </section>
  );
}

function IssueHistory({
  timeline,
  zone,
  page,
  setPage
}: {
  timeline: IssueTimeline;
  zone: string | undefined;
  page: number;
  setPage: (value: number) => void;
}) {
  const { t } = useTranslation();
  const { revision, changes } = timeline;
  return (
    <details>
      <summary>{t('explore.logIssues.lifecycle.history', { count: revision })}</summary>
      <ol className={styles.members}>
        {changes.map(change => (
          <li key={change.revision}>
            <time title={change.changedNs}>{formatIssueTime(change.changedNs, zone)}</time>
            {' · '}
            {t('explore.logIssues.lifecycle.' + change.status)}
            {' · '}
            {change.actor ?? t('explore.logIssues.lifecycle.system')}
            {change.reason !== 'manual' && <> · {t('explore.logIssues.lifecycle.reason.' + change.reason)}</>}
            {change.evidenceNs && change.evidenceNs !== change.changedNs && (
              <>
                {' '}
                ·{' '}
                <time title={change.evidenceNs}>
                  {t('explore.logIssues.lifecycle.occurrenceTime', {
                    time: formatIssueTime(change.evidenceNs, zone)
                  })}
                </time>
              </>
            )}
          </li>
        ))}
      </ol>
      <PatternPager page={page} size={20} total={revision} onPage={setPage} t={t} />
    </details>
  );
}

function TriageControls({
  timeline,
  editable,
  busy,
  username,
  submit
}: {
  timeline: IssueTimeline;
  editable: boolean;
  busy: boolean;
  username: string;
  submit: (action: IssueAction) => void;
}) {
  const { t } = useTranslation();
  const { status, owner } = timeline;
  const active = status === 'open' || status === 'reviewed';
  const assignment = owner === username ? 'unassign' : 'claim';
  return (
    <div className={styles.filters}>
      <label>
        {t('explore.logIssues.lifecycle.status')}{' '}
        {editable ? (
          <Select<IssueTimeline['status']>
            aria-label={t('explore.logIssues.lifecycle.status')}
            value={status}
            className={styles.issueSelect ?? ''}
            aria-disabled={busy || undefined}
            loading={busy}
            onChange={value => {
              if (!busy) submit(value);
            }}
            onKeyDown={keepPopupEscape}
            options={(['open', 'reviewed', 'resolved', 'excluded'] as const).map(value => ({
              value,
              label: t('explore.logIssues.lifecycle.' + value)
            }))}
          />
        ) : (
          t('explore.logIssues.lifecycle.' + status)
        )}
      </label>
      <span>
        {owner ? t('explore.logIssues.lifecycle.owner', { owner }) : t('explore.logIssues.lifecycle.unassigned')}
      </span>
      {active && editable && (
        <Button
          aria-disabled={busy || undefined}
          onClick={() => {
            if (!busy) submit(assignment);
          }}
        >
          {t('explore.logIssues.lifecycle.' + assignment)}
        </Button>
      )}
    </div>
  );
}

function keepPopupEscape(event: KeyboardEvent) {
  if (
    event.key === 'Escape' &&
    event.target instanceof HTMLElement &&
    event.target.getAttribute('aria-expanded') === 'true'
  )
    event.stopPropagation();
}
