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
import { OperationalCommandBar } from '@/shared/operational-page';
import type { SharedTimeValue } from '@/shared/time';
import type { TFunction } from 'i18next';
import { useState, type ReactNode } from 'react';
import type { LogQueryBuilderViewModel } from '../model/explore-log-builder-model';
import type { LogScopeSuggestions } from '../model/explore-log-scope-suggestions';
import type { LogSearchSuggestions } from '../model/explore-log-search-authoring';
import type { ExploreQuery, ExploreQueryPatch } from '../model/explore-model';
import type { RecentLogSearchesViewModel } from '../model/explore-recent-log-searches';
import type { ExploreSubmissionViewModel, LogExploreSubmissionDraft } from '../model/explore-submission-model';
import { TracePendingFilters } from './trace-pending-filters';
import { ExploreActiveFilters } from './explore-active-filters';
import { ExploreLogOrderRecovery } from './explore-log-order-recovery';
import { type LogQueryEditorMode } from './explore-log-query-builder';
import type { MetricPlanEditorProps } from './explore-metric-plan-editor';
import styles from './explore-query-bar.module.css';
import { ExploreQueryBody } from './explore-query-body';
import { ExploreQueryActions } from './explore-query-command';
import { ExploreQueryControls } from './explore-query-controls';
import { ExploreQueryFilters } from './explore-query-filter-panel';
import layout from './explore-query-layout.module.css';
import { ExploreRecentLogSearches } from './explore-recent-log-searches';
import { useExploreQueryCommand } from './use-explore-query-command';

type Props = {
  history: RecentLogSearchesViewModel;
  searchSuggestions?: LogSearchSuggestions | undefined;
  query: ExploreQuery;
  t: TFunction;
  updateQuery: (changes: ExploreQueryPatch) => void;
  updateScope: (changes: ExploreQueryPatch) => void;
  refresh: () => Promise<void>;
  time: SharedTimeValue | null | undefined;
  submission: ExploreSubmissionViewModel;
  editor: LogQueryBuilderViewModel;
  suggestions?: LogScopeSuggestions | undefined;
  results?: ReactNode;
  facets?: ReactNode;
  logAuthoring?: ReactNode;
  logTrend?: ReactNode;
  metricEditor?: MetricPlanEditorProps | undefined;
};

export function ExploreQueryBar(props: Props) {
  const { query, t, submission, editor, results, history } = props;
  const [logFiltersOpen, setLogFiltersOpen] = useState(false);
  const { mode, lossless, changeMode, submit, restore, queryRef, traceRail } = useExploreQueryCommand({
    submission,
    editor,
    history
  });
  const activeFilters = activeFiltersForQuery(props);
  const recent = submission.draft.signal === 'logs' && <ExploreRecentLogSearches {...{ history, t, restore }} />;
  return (
    <div
      ref={queryRef}
      className={[styles.form, results && layout.queryWorkspace].filter(Boolean).join(' ')}
      data-explore-query-layout={results ? 'split' : 'stack'}
    >
      <form
        data-explore-query-form
        tabIndex={-1}
        className={layout.commandForm}
        aria-label={t('explore.queryToolbar')}
        onSubmit={submit}
      >
        <ExploreQueryCommand {...props} {...{ recent, restore, mode, lossless, changeMode }} />
      </form>
      <ExploreLogOrderRecovery query={query} submission={submission} t={t} />
      {query.signal !== 'logs' && activeFilters}
      {!traceRail.visible && <TracePendingFilters {...{ query, submission, queryRef, t }} />}
      {props.logAuthoring}
      {props.logTrend}
      <ExploreQueryBody
        traceRail={traceRail}
        query={query}
        draft={submission.draft}
        facets={props.facets}
        activeFilters={query.signal === 'logs' ? activeFilters : undefined}
        results={results}
        submit={submit}
        t={t}
      >
        {query.signal === 'logs' ? (
          <details
            className={styles.logFilterDisclosure}
            open={logFiltersOpen || mode === 'code' || !editor.valid}
            onToggle={event => setLogFiltersOpen(event.currentTarget.open)}
          >
            <summary>{t('explore.logFacets.core.moreFilters')}</summary>
            <ExploreQueryFilters {...props} mode={mode} />
          </details>
        ) : (
          <ExploreQueryFilters {...props} mode={mode} />
        )}
      </ExploreQueryBody>
    </div>
  );
}

function ExploreQueryCommand(
  props: Props & {
    recent?: ReactNode;
    restore: (entry: LogExploreSubmissionDraft) => void;
    mode: LogQueryEditorMode;
    lossless: boolean;
    changeMode: (mode: LogQueryEditorMode) => void;
  }
) {
  const { query, t, refresh, submission, editor, metricEditor, history, restore } = props;
  if (metricEditor) {
    return (
      <ExploreQueryControls
        {...props}
        metricRows
        draft={submission.draft}
        updateField={submission.updateField}
        actions={<ExploreQueryActions refreshFirst {...{ query, submission, editor, refresh, t }} />}
      />
    );
  }
  if (query.signal === 'traces') {
    return (
      <ExploreQueryControls
        {...props}
        draft={submission.draft}
        updateField={submission.updateField}
        actions={<ExploreQueryActions {...{ query, submission, editor, refresh, t }} />}
      />
    );
  }
  return (
    <OperationalCommandBar
      primary={
        <ExploreQueryControls
          {...props}
          metricRows={Boolean(metricEditor)}
          draft={submission.draft}
          updateField={submission.updateField}
          recentQueries={history.entries}
          restoreRecentQuery={restore}
        />
      }
      secondary={<ExploreQueryActions {...{ query, submission, editor, refresh, t }} />}
    />
  );
}

function activeFiltersForQuery({ query, t, updateQuery, submission }: Props) {
  return (
    <ExploreActiveFilters
      query={query}
      t={t}
      updateQuery={updateQuery}
      removeFilter={submission.removeFilter}
      removeFilters={submission.removeFilters}
    />
  );
}
