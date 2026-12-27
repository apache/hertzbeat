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
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useLogAdministratorIdentity } from '../controller/use-log-preference-scope';
import { buildAlertRuleNewPath } from '@/shared/navigation/app-paths';
import type { IssueMonitorCondition } from '@/shared/navigation/log-monitor-draft';
import type { IssueFilters } from '../model/log-error-issues';

export function LogIssueMonitorAction({ scope, filters }: { scope: string; filters: IssueFilters }) {
  const administrator = useLogAdministratorIdentity();
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const params = new URL(scope, 'http://local').searchParams;
  const end = Number(params.get('end')),
    windowMs = end - Number(params.get('start'));
  if (!administrator || params.get('source') === 'self' || filters.excluded || windowMs <= 0 || windowMs > 86_400_000)
    return null;
  for (const key of ['source', 'end', 'start']) params.delete(key);
  const condition: IssueMonitorCondition = {
    version: 2,
    input: Object.fromEntries(params),
    windowMs,
    issueState: 'new',
    issueMeasure: 'occurrences',
    comparator: '>',
    threshold: 0,
    ...(filters.release && { release: filters.release }),
    ...(filters.filter && { filter: filters.filter })
  };
  return (
    <Button
      onClick={() =>
        void navigate(buildAlertRuleNewPath('periodic'), {
          state: { logMonitor: { condition, end, observed: null, returnTo: location.pathname + location.search } }
        })
      }
    >
      {t('explore.logIssues.monitor.create')}
    </Button>
  );
}
