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

import type { ReactNode } from 'react';
import { TraceResultsToolbar } from '../components/explore-trace-view-toolbar';
import type { useExplorePageController } from '../controller/use-explore-page-controller';
import type { useTraceAnalytics } from '../controller/use-trace-analytics';
import { ExploreTraceHistogram } from '../components/explore-trace-histogram';
import { ExploreTraceGroups } from '../components/explore-trace-groups';
import { ExploreSpanTable } from '../components/explore-span-table';
import { TraceResultContext } from '../components/trace-result-context';
import { TraceFacetVisibilityButton } from '../components/explore-log-facet-visibility';
import { TraceSearchResultTools } from './trace-search-result-tools';
import { TRACE_COLUMNS, useSignalTableLayout, type HertzBeatTraceDisplay } from '@/platform/perses';
import { encodeTraceView } from '../model/explore-trace-view';
import { hasTraceQueryEvidence, visibleTraceTable } from '../model/explore-result-model';
import { LogViewNotice } from '../components/explore-log-view-notice';
import { buildExplorePath } from '../model/explore-model';
import { readTraceFacetGroup, traceFacetAction } from '../model/explore-trace-facet-action';
import type { TraceSpanRow } from '../model/explore-trace-analytics';
import styles from '../components/explore-trace-population.module.css';
type Props = {
  controller: ReturnType<typeof useExplorePageController>;
  analytics: ReturnType<typeof useTraceAnalytics>;
  children: ReactNode;
};
export function ExploreTraceWorkspaceResults({ controller, analytics, children }: Props) {
  const { view, histogram } = analytics;
  const { view: selected, onChange } = view;
  const layout = useSignalTableLayout(
    selected.population === 'matched_spans' ? 'traces.spans' : 'traces.list',
    TRACE_COLUMNS
  );
  const columnControls: NonNullable<HertzBeatTraceDisplay['columnControls']> = {
    widths: layout.widths,
    onResize: layout.resize,
    onReorder: columns => onChange({ ...selected, columns })
  };
  if (controller.query.signal !== 'traces') return children;
  const matchedList = selected.mode === 'list' && selected.population === 'matched_traces';
  const embedded = matchedList && hasTraceQueryEvidence(controller.result);
  const current = ['ready', 'empty'].includes(controller.result.kind);
  const primary =
    matchedList || !visibleTraceTable(controller.result, selected.mode, analytics.groups, analytics.spans);
  const controls = <TraceSearchResultTools analytics={analytics} reset={layout.reset} current={current && !primary} />;
  return (
    <>
      <LogViewNotice display={view} />
      <TraceResultsToolbar view={view} />
      <ExploreTraceHistogram
        load={histogram}
        sharedCoverage={analytics.shared?.trend}
        retry={histogram.retry}
        onWindowChange={
          current
            ? selected => controller.updateQuery({ ...selected, pageIndex: undefined, windowMode: undefined })
            : undefined
        }
      />
      {!embedded && (
        <div className={styles.controls} data-signal-result-toolbar>
          <TraceFacetVisibilityButton />
          {controls}
        </div>
      )}
      {primary ? (
        <TraceResultContext.Provider value={embedded ? { controls, columnControls } : null}>
          {children}
        </TraceResultContext.Provider>
      ) : (
        <TracePopulationResult controller={controller} analytics={analytics} columnControls={columnControls} />
      )}
    </>
  );
}

function TracePopulationResult({
  controller,
  analytics,
  columnControls
}: Omit<Props, 'children'> & { columnControls: NonNullable<HertzBeatTraceDisplay['columnControls']> }) {
  const { view, spans, groups, window } = analytics;
  const selected = view.view;
  const query = controller.query;
  if (query.signal !== 'traces') return null;
  const ready = ['ready', 'empty'].includes(controller.result.kind);
  const draft = controller.submission.draft;
  const canGroup =
    ready && draft.signal === 'traces' && readTraceFacetGroup(draft, query, selected.groupBy).state === 'ready';
  const group = (value: string) => {
    const draft = controller.submission.draft;
    if (draft.signal !== 'traces' || !ready) return;
    const update = traceFacetAction(
      draft,
      query,
      selected.groupBy,
      value,
      analytics.facetSelection.mode(selected.groupBy)
    );
    if (update) controller.submission.updateField(update);
  };
  return selected.mode === 'list' ? (
    <ExploreSpanTable
      load={spans}
      retry={spans.retry}
      display={{ ...selected, columnControls }}
      onReorder={columnControls.onReorder}
      onPage={
        ready && window
          ? (pageIndex, spanPageSize) =>
              controller.updateQuery({
                pageIndex: pageIndex || undefined,
                start: window.from,
                end: window.to,
                windowMode: undefined,
                ...(spanPageSize !== undefined && { traceView: encodeTraceView({ ...selected, spanPageSize }) })
              })
          : undefined
      }
      onOpen={ready ? row => openSpan(controller, window, row) : undefined}
      timeZone={query.timeZone}
    />
  ) : (
    <ExploreTraceGroups load={groups} retry={groups.retry} onGroup={canGroup ? group : undefined} />
  );
}

function openSpan(controller: Props['controller'], window: Props['analytics']['window'], row: TraceSpanRow) {
  const query = controller.query;
  if (query.signal !== 'traces' || !window || controller.result.kind !== 'ready') return;
  const returnTo = buildExplorePath({ ...query, start: window.from, end: window.to, windowMode: undefined });
  controller.openPath(
    buildExplorePath({
      ...query,
      traceId: row.traceId,
      spanId: row.spanId,
      start: window.from,
      end: window.to,
      timeZone: query.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
      returnTo
    })
  );
}
