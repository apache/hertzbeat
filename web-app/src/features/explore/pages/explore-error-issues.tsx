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

import { lazy, Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import type { ExactTimeWindow } from '@/shared/query-context';
import { useLogPreferenceScope } from '../controller/use-log-preference-scope';
import { issueRequest } from '../controller/use-log-error-issues';
import { LogIssueDisclosure } from '../components/log-issue-disclosure';
import type { LogExploreQuery } from '../model/explore-query';

const IssueList = lazy(async () => ({ default: (await import('./log-issue-list')).IssueList }));

export function ExploreErrorIssues({
  query,
  window,
  revision
}: {
  query: LogExploreQuery;
  window: ExactTimeWindow;
  revision: number;
}) {
  const { t } = useTranslation();
  const actor = useLogPreferenceScope();
  if (
    !actor ||
    query.live ||
    query.logRecordUid ||
    query.logCalculatedV2 ||
    query.logSubquery ||
    query.logReferenceJoin
  )
    return null;
  const request = issueRequest(actor, query, window, revision);
  const origin = { ...query, start: window.from, end: window.to, windowMode: undefined, autoRefreshMs: undefined };
  return (
    <LogIssueDisclosure key={JSON.stringify(request)}>
      <Suspense fallback={<span role="status">{t('common.loading')}</span>}>
        <IssueList query={origin} request={request} />
      </Suspense>
    </LogIssueDisclosure>
  );
}
