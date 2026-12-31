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

import { useTranslation } from 'react-i18next';
import type { useTraceAnalytics } from '../controller/use-trace-analytics';
import { ExploreSpanExport } from '../components/explore-span-export';
import { ExploreTraceColumns } from '../components/explore-trace-columns';
import styles from '../components/explore-trace-population.module.css';
type Props = {
  analytics: ReturnType<typeof useTraceAnalytics>;
  reset: () => void;
  current: boolean;
};
export function TraceSearchResultTools({ analytics, reset, current }: Props) {
  const { t, i18n } = useTranslation();
  const { view: selected, onChange } = analytics.view;
  const spanPage = current ? currentSpanPage(analytics) : undefined;
  const count = spanPage?.totalElements ?? (current ? currentGroupCount(analytics) : undefined);
  return (
    <>
      {count !== undefined && (
        <span className={styles.spanCount} data-signal-result-summary>
          <strong>{count.toLocaleString(i18n.language)}</strong>{' '}
          {t(
            selected.population === 'matched_spans'
              ? 'exploreTrace.resultTools.matchingSpans'
              : 'exploreTrace.resultTools.matchingTraces',
            {
              count
            }
          )}
        </span>
      )}
      {selected.mode === 'list' && (
        <div className={styles.resultActions}>
          {spanPage && <ExploreSpanExport rows={spanPage.content} pageIndex={spanPage.pageIndex} current />}
          <ExploreTraceColumns
            population={selected.population}
            display={selected}
            onResetWidths={reset}
            onChange={display => onChange({ ...selected, ...display })}
          />
        </div>
      )}
    </>
  );
}
function currentSpanPage({ view, spans }: Props['analytics']) {
  return view.view.population === 'matched_spans' &&
    view.view.mode === 'list' &&
    spans.state === 'ready' &&
    spans.data?.state === 'ready'
    ? spans.data.data
    : null;
}

function currentGroupCount({ view, groups }: Props['analytics']) {
  if (view.view.mode !== 'groups' || groups.state !== 'ready') return undefined;
  const result = groups.data;
  if (result?.state !== 'ready' || result.population !== view.view.population) return undefined;
  return result.data?.groupBy === view.view.groupBy ? result.data.totalCount : undefined;
}
