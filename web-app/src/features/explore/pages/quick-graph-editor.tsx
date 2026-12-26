/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
import { MetricReferenceDialog } from './metric-reference-dialog';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Button, Input, type InputRef } from 'antd';
import { useTranslation } from 'react-i18next';
import { HertzBeatTimeZoneProvider } from '@/platform/perses';
import { QUICK_GRAPH_TITLE_LIMIT } from '@/shared/navigation/quick-graph';
import type { ExactTimeWindow } from '@/shared/query-context';
import { ExploreCompactTimeControl } from '../components/explore-compact-time-control';
import { ExploreDashboardAction } from '../components/explore-dashboard-action';
import { ExploreMetricPlanEditor } from '../components/explore-metric-plan-editor';
import { ExploreMetricPlanInvalid } from '../components/explore-metric-plan-invalid';
import { ExploreMetricQueryControls } from '../components/explore-metric-query-controls';
import { ExploreLoadingResult, ExploreMessageResult } from '../components/explore-state-panel';
import { DeclaringMetricResult } from './declare-metric-incident';
import { useQuickGraph } from '../controller/use-quick-graph';
import { QuickGraphShare } from '../components/quick-graph-share';
import { metricQueryCaption } from '../model/metric-query-caption';
import { refreshFailureMessageKey } from './explore-result-messages';
import styles from './quick-graph-dialog.module.css';

const ExploreMetricWorkspaceCatalog = lazy(async () => {
  const { QuickGraphCatalog } = await import('./explore-workspace-metric-catalog');
  return { default: QuickGraphCatalog };
});

type Props = {
  search: string | undefined;
  timeWindow: ExactTimeWindow | undefined;
  initialTitle: string;
  onClose: () => void;
};
type Graph = ReturnType<typeof useQuickGraph>;

export function QuickGraphEditor({ search, timeWindow, initialTitle, onClose }: Props) {
  const { t } = useTranslation();
  const graph = useQuickGraph(search, timeWindow);
  const [title, setTitle] = useState(initialTitle);
  const titleInput = useRef<InputRef>(null);
  useEffect(() => {
    titleInput.current?.focus({ preventScroll: true });
  }, []);
  const suggestedTitle = metricQueryCaption(graph.query, graph.data?.composition?.plan, graph.data?.query);
  const zone = graph.query.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const ready = graph.valid && !graph.loading && !graph.failure && graph.state.kind === 'ready';
  const path = ready && !graph.dirty ? graph.sharePath(title) : undefined;
  return (
    <HertzBeatTimeZoneProvider timeZone={zone}>
      <div className={styles.workspace}>
        <div className={styles.toolbar}>
          <Input
            ref={titleInput}
            aria-label={t('quickGraph.graphTitle')}
            placeholder={suggestedTitle || t('quickGraph.graphTitle')}
            maxLength={QUICK_GRAPH_TITLE_LIMIT}
            value={title}
            onChange={event => setTitle(event.target.value)}
          />
          <ExploreCompactTimeControl query={graph.query} updateScope={graph.update} t={t} />
        </div>
        <QuickGraphQuery graph={graph} />
        <QuickGraphPreview graph={graph} title={title} leave={onClose} />
      </div>
      <div className={styles.actions}>
        <Button onClick={onClose}>{t('common.close')}</Button>
        <QuickGraphShare path={path} />
        <ExploreDashboardAction
          query={graph.query}
          timeWindow={graph.timeWindow}
          timeZone={zone}
          panelTitle={(title.trim() || suggestedTitle).slice(0, QUICK_GRAPH_TITLE_LIMIT)}
          blocked={!ready}
          dirty={graph.dirty}
          canWrite={graph.canWrite}
        />
      </div>
    </HertzBeatTimeZoneProvider>
  );
}

function QuickGraphQuery({ graph }: { graph: Graph }) {
  const { t } = useTranslation();
  const { metricEditor, submission, query } = graph;
  const [catalog, setCatalog] = useState(false);
  return (
    <form
      className={styles.query}
      onSubmit={event => {
        event.preventDefault();
        submission.submit();
      }}
    >
      <ExploreMetricQueryControls
        query={query}
        updateScope={graph.update}
        t={t}
        draft={submission.draft}
        updateField={submission.updateField}
        actions={
          <Button type="primary" htmlType="submit">
            {t('common.query')}
          </Button>
        }
      />
      {metricEditor?.invalid ? (
        <ExploreMetricPlanInvalid reset={() => submission.updateField({ field: 'metricPlan', value: '' })} />
      ) : (
        metricEditor && (
          <>
            <ExploreMetricPlanEditor {...metricEditor} referenceDialog={MetricReferenceDialog} />
            <Button type="text" aria-expanded={catalog} onClick={() => setCatalog(current => !current)}>
              {t('exploreMetric.catalog')}
            </Button>
            {catalog && (
              <Suspense fallback={<span role="status">{t('common.loading')}</span>}>
                <ExploreMetricWorkspaceCatalog controller={graph} metricEditor={metricEditor} t={t} />
              </Suspense>
            )}
          </>
        )
      )}
    </form>
  );
}

function QuickGraphPreview({ graph, title, leave }: { graph: Graph; title: string; leave: () => void }) {
  const { t } = useTranslation();
  if (!graph.valid)
    return <ExploreMessageResult kind="error" message={t('explore.metricComposition.states.invalid_query')} />;
  if (graph.failure)
    return (
      <ExploreMessageResult
        kind="error"
        message={t(refreshFailureMessageKey(graph.failure))}
        retry={graph.retry}
        retryLabel={t('common.retry')}
      />
    );
  if (graph.loading) return <ExploreLoadingResult />;
  return (
    <DeclaringMetricResult
      {...graph}
      graphTitle={title}
      alertReturnPath={graph.canDeclare ? graph.sharePath(title) : undefined}
      onLeaveGraph={leave}
      t={t}
      onViewChange={graph.updateView}
      onTimeWindowChange={({ from, to }) => graph.update({ start: from, end: to })}
    />
  );
}
