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
import type { IssueFilters, LogIssue } from '../model/log-error-issues';
import { useLogErrorIssues } from '../controller/use-log-error-issues';
import type { IssueRequest } from '../controller/log-issue-request';
import { LogIssueTable } from '../components/log-issue-table';
import { LogIssueMonitorAction } from './log-issue-monitor-action';
import { LogIssueFilters } from '../components/log-issue-filters';
import { PatternPager } from '../components/log-pattern-controls';
import { LogIssueMembers } from './log-issue-members';
import type { LogExploreQuery } from '../model/explore-query';

type Props = { request: IssueRequest; query: LogExploreQuery };
const initial: IssueFilters = { order: 'users', release: '', filter: '' };
export function IssueList({ request, query }: Props) {
  const { t } = useTranslation();
  const [filters, setFilters] = useState(initial),
    [page, setPage] = useState(0);
  const [selected, setSelected] = useState<ReturnType<typeof selectIssue>>();
  const read = useLogErrorIssues(request, filters, page);
  const data = read.data;
  return (
    <>
      <LogIssueMonitorAction scope={request.scope} filters={filters} />
      <LogIssueFilters
        filters={filters}
        onApply={v => {
          setPage(0);
          setSelected(undefined);
          setFilters(v);
        }}
      />
      {read.isError && (
        <p role="status">
          {t('explore.logIssues.failed')} <Button onClick={() => void read.refetch()}>{t('common.retry')}</Button>
        </p>
      )}
      {read.isPending && <p role="status">{t('common.loading')}</p>}
      {!read.isError &&
        data &&
        (data.state === 'ready' ? (
          <>
            <p>
              {t('explore.logIssues.coverage', {
                errors: data.errors,
                ungrouped: data.ungrouped,
                issues: data.matchedIssues
              })}
            </p>
            {data.items.length > 0 && (
              <LogIssueTable
                items={data.items}
                zone={query.timeZone}
                select={(issue, trigger) => setSelected(selectIssue(issue, trigger))}
              />
            )}
            <PatternPager page={page} size={20} total={data.matchedIssues} onPage={setPage} t={t} />
          </>
        ) : (
          <p role="status">{t('explore.logIssues.budget')}</p>
        ))}
      {selected && (
        <LogIssueMembers
          issue={selected.issue}
          {...{ request, filters, query }}
          close={() => {
            setSelected(undefined);
            requestAnimationFrame(() => selected.restoreFocus());
          }}
        />
      )}
    </>
  );
}

function selectIssue(issue: LogIssue, trigger: HTMLElement) {
  const summary = trigger.closest('details')?.querySelector('summary');
  return { issue, restoreFocus: () => (trigger.isConnected ? trigger : summary)?.focus() };
}
