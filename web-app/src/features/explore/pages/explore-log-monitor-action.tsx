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

import { useLogAdministratorIdentity } from '../controller/use-log-preference-scope';
import { Button, Tooltip } from 'antd';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import { DEFAULT_LOG_ANALYSIS, type LogAnalysisResult } from '@/platform/perses';
import { buildAlertRuleNewPath } from '@/shared/navigation/app-paths';
import { useLogAnalysis } from '../controller/use-log-analysis';
import { readLogAnalysisDraft } from '../model/explore-log-analysis';
import { logMonitorPlan } from '../controller/explore-log-monitor';
import type { LogExploreQuery } from '../model/explore-query';
import type { ExplorePageResultState } from '../model/explore-result-model';

type Props = { query: LogExploreQuery; result: ExplorePageResultState; dirty: boolean };

function currentLogResult(result: ExplorePageResultState) {
  return (result.kind === 'ready' || result.kind === 'empty') && result.signal === 'logs' ? result : undefined;
}

function appliedValue(rows: number | undefined, data: LogAnalysisResult | undefined, scalar: boolean) {
  if (!scalar) return rows;
  if (!data) return undefined;
  return data.measure ? (data.groups[0]?.measurement?.value ?? null) : data.matchingTotal;
}

function disabledReason(
  plan: ReturnType<typeof logMonitorPlan>,
  dirty: boolean,
  result: ExplorePageResultState,
  analysisState?: ReturnType<typeof useLogAnalysis>['state']
) {
  if (dirty) return 'dirty';
  if (plan === 'pending' && result.kind !== 'loading' && result.kind !== 'refreshing') return 'invalid';
  if (typeof plan === 'string') return plan;
  if (analysisState === 'loading' || analysisState === 'idle') return 'pending';
  if (analysisState && analysisState !== 'ready') return 'invalid';
  return undefined;
}

export function ExploreLogMonitorAction({ query, result, dirty }: Props) {
  const canWrite = Boolean(useLogAdministratorIdentity());
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const resultPage = currentLogResult(result);
  const window = resultPage?.window;
  const plan = logMonitorPlan(query, window);
  const analysis = readLogAnalysisDraft(query.logAnalysis) ?? DEFAULT_LOG_ANALYSIS;
  const scalar = analysis.representation !== 'logs';
  const load = useLogAnalysis(query, analysis, window, canWrite && !dirty && typeof plan === 'object');
  if (!canWrite) return null;
  const reason = disabledReason(plan, dirty, result, scalar ? load.state : undefined);
  const open = () => {
    if (reason || typeof plan === 'string' || !window) return;
    const observed = appliedValue(resultPage?.data.totalElements, load.data, scalar);
    if (observed === undefined) return;
    const returnTo = location.pathname + location.search;
    void navigate(buildAlertRuleNewPath('periodic'), {
      state: { logMonitor: { condition: plan, end: window.to, observed, returnTo } }
    });
  };
  return (
    <>
      <Tooltip title={reason && t(`explore.logMonitor.${reason}`)}>
        <span>
          <Button disabled={Boolean(reason)} onClick={open}>
            {t('explore.logMonitor.create')}
          </Button>
        </span>
      </Tooltip>
      {reason && reason !== 'pending' && <span role="status">{t(`explore.logMonitor.${reason}`)}</span>}
    </>
  );
}
