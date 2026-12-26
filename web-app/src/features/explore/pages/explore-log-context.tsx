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

import type { ExactTimeWindow } from '@/shared/query-context';
import { useLogInvestigationController } from '../controller/use-log-investigation-controller';
import { ExploreLogContextPane } from '../components/explore-log-context-pane';
import { LogRelatedEvidence } from '../components/explore-log-related-evidence';
import { traceAction } from '../components/log-trace-action';
import {
  buildLogInvestigationMetricsPath,
  buildLogInvestigationTopologyPath
} from '../model/explore-investigation-handoff-model';
import { ExploreLogResourceContext } from './explore-log-resource-context';
import type { LogExploreQuery } from '../model/explore-query';
import type { LogRow } from '../model/explore-signal-contract';
type ContextProps = {
  query: LogExploreQuery;
  row: LogRow;
  timeWindow: ExactTimeWindow;
  evidenceCurrent: boolean;
  openPath: (path: string) => void;
};

function exactLogQuery({ query, row, timeWindow, evidenceCurrent }: ContextProps): LogExploreQuery {
  return {
    ...query,
    logRecordUid: evidenceCurrent ? (row.logRecordUid ?? undefined) : undefined,
    start: timeWindow.from,
    end: timeWindow.to,
    timeZone: query.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
    live: false,
    windowMode: undefined,
    autoRefreshMs: undefined,
    traceId: undefined,
    spanId: undefined
  };
}

export function ExploreLogContext(props: ContextProps) {
  const { query, row, timeWindow, evidenceCurrent, openPath } = props;
  const focusedQuery = exactLogQuery(props);
  const controller = useLogInvestigationController(focusedQuery);
  const { state } = controller;
  const ready =
    evidenceCurrent &&
    controller.evidenceCurrent &&
    state.kind === 'ready' &&
    state.snapshot.selectedLog.state === 'ready' &&
    state.snapshot.logRecordUid === row.logRecordUid;
  const metrics = ready ? buildLogInvestigationMetricsPath(focusedQuery, state.snapshot) : undefined;
  const topology =
    ready && query.source !== 'self' ? buildLogInvestigationTopologyPath(state.snapshot, query.timeZone) : undefined;
  return (
    <>
      {ready && row.logRecordUid && (
        <>
          <LogRelatedEvidence
            state={state}
            evidenceCurrent={evidenceCurrent}
            onOpenWholeTrace={() => traceAction({ ...row, spanId: null }, query, timeWindow, openPath)?.()}
            onOpenMetrics={metrics ? () => openPath(metrics) : undefined}
            onOpenTopology={topology ? () => openPath(topology) : undefined}
          />
          <ExploreLogResourceContext
            key={row.logRecordUid}
            uid={row.logRecordUid}
            query={query}
            row={row}
            window={timeWindow}
          />
        </>
      )}
      <ExploreLogContextPane
        state={controller.state}
        current={controller.evidenceCurrent}
        evidenceCurrent={evidenceCurrent}
        timeZone={query.timeZone}
        onRetry={() => void controller.refetch()}
      />
    </>
  );
}
