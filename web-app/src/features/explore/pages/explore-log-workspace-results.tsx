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

import { LogGroupToolbar } from '../components/log-group-toolbar';
import { ExploreLogTransactionWorkspace } from './explore-log-transaction-workspace';
import { useLogWorkspaceSources } from '../controller/use-log-workspace-sources';
import { ExploreLogComparisonResult } from '../components/explore-log-comparison-result';
import { ExploreLogFormulaOnlyResult } from '../components/explore-log-formula-only-result';
import { comparisonNavigation, analysisNavigation } from '../controller/explore-log-comparison-navigation';
import { readAnalysis, workspaceAnalysis } from '../controller/explore-log-workspace-analysis';
import type { ReactNode } from 'react';
import { logQueryEvidence } from '../model/explore-result-model';
import type { LogExploreQuery } from '../model/explore-query';
import type { TFunction } from 'i18next';
import type { useExplorePageController } from '../controller/use-explore-page-controller';
import { groupExportLoader } from '../controller/log-group-download';
import { ExploreLogAnalysisResult } from '../components/explore-log-analysis-result';
import { ExploreLogQuerySetResult } from '../components/explore-log-query-set-result';
import { useCalculatedAnalysis } from '../controller/use-calculated-analysis';
import { ExploreCalculatedAnalysisResult } from '../components/explore-calculated-analysis-result';
import { draftFromQuery } from '../model/explore-submission-model';

type Props = {
  controller: ReturnType<typeof useExplorePageController>;
  t: TFunction;
  children: ReactNode;
};
export function ExploreLogWorkspaceResults({ controller, t, children }: Props) {
  if (
    controller.query.signal !== 'logs' ||
    (controller.query.live && controller.query.logAggregation !== 'transactions') ||
    controller.query.logRecordUid
  )
    return children;
  if (controller.query.logCalculatedV2 !== undefined || controller.query.logSubquery !== undefined)
    return (
      <CalculatedWorkspace controller={controller} query={controller.query} t={t}>
        {children}
      </CalculatedWorkspace>
    );
  return (
    <ExploreLogTransactionWorkspace controller={controller} t={t}>
      <HistoricalLogWorkspace controller={controller} t={t}>
        {children}
      </HistoricalLogWorkspace>
    </ExploreLogTransactionWorkspace>
  );
}

function CalculatedWorkspace({ controller, query, t, children }: Props & { query: LogExploreQuery }) {
  const { result } = controller;
  const analysis = readAnalysis(query.logAnalysis);
  const evidence = logQueryEvidence(result);
  const window = evidence?.window;
  const revision = evidence?.revision ?? 0;
  const active = analysis.valid && analysis.value.representation === 'timeseries';
  const load = useCalculatedAnalysis(query, window, active, revision);
  if (!active || !window) return children;
  const current =
    result.kind === 'ready' && JSON.stringify(controller.submission.draft) === JSON.stringify(draftFromQuery(query));
  return (
    <GroupedResult load={load}>
      <ExploreCalculatedAnalysisResult
        load={load}
        t={t}
        onTimeWindowChange={
          current && load.state === 'ready'
            ? selected => {
                if (selected.from >= window.from && selected.to <= window.to && selected.from < selected.to)
                  controller.updateQuery({
                    start: selected.from,
                    end: selected.to,
                    windowMode: undefined,
                    pageIndex: undefined,
                    autoRefreshMs: undefined
                  });
              }
            : undefined
        }
      />
    </GroupedResult>
  );
}

function HistoricalLogWorkspace({ controller, t, children }: Props) {
  const { query, result } = controller;
  const { valid, applied } = workspaceAnalysis(controller);
  const sources = useLogWorkspaceSources(query, result, applied, valid, controller.handoff);
  if (!valid) return null;
  if (!sources.enabled || applied.representation === 'logs') return children;
  const { window, load, comparison, querySet } = sources;
  const applyAutomaticInterval = () =>
    controller.submission.applyLogPatch({ logAnalysis: JSON.stringify({ ...applied, intervalMs: undefined }) });
  const resultProps = {
    t,
    timeZone: query.timeZone,
    onUseAuto: applyAutomaticInterval
  };
  const loadAll = groupExportLoader(query, applied);
  return applied.querySet ? (
    <GroupedResult load={querySet}>
      <ExploreLogQuerySetResult
        load={querySet}
        t={t}
        onUseAuto={resultProps.onUseAuto}
        formulaFunctions={applied.querySet.formulas}
      />
    </GroupedResult>
  ) : applied.comparison?.search !== undefined ? (
    <GroupedResult load={comparison}>
      <ExploreLogComparisonResult
        key={JSON.stringify(applied.comparison)}
        load={comparison}
        hidden={applied.comparison.hidden}
        {...resultProps}
        {...comparisonNavigation(controller, comparison, applied, window)}
      />
    </GroupedResult>
  ) : applied.comparison?.formula ? (
    <GroupedResult load={load}>
      <ExploreLogFormulaOnlyResult
        loadAll={loadAll}
        load={load}
        formula={applied.comparison.formula}
        hidden={applied.comparison.hidden ?? []}
        {...resultProps}
        onTimeWindowChange={analysisNavigation(controller, load, window).onTimeWindowChange}
      />
    </GroupedResult>
  ) : (
    <GroupedResult load={load}>
      <ExploreLogAnalysisResult
        loadAll={loadAll}
        load={load}
        {...resultProps}
        representation={applied.representation}
        {...analysisNavigation(controller, load, window)}
      />
    </GroupedResult>
  );
}

function GroupedResult({ load, children }: { load: { state: string; data?: unknown }; children: ReactNode }) {
  return (
    <>
      {(load.state !== 'ready' || !load.data) && <LogGroupToolbar />}
      {children}
    </>
  );
}
