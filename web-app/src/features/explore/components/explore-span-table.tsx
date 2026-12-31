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

/* Licensed to the Apache Software Foundation (ASF) under the Apache License, Version 2.0. */
import { useLayoutEffect, useRef, type RefObject } from 'react';
import { TraceSpanRows } from '@/platform/perses';
import { Button } from 'antd';
import { SignalEmptyState } from './signal-result-frame';
import { useTranslation } from 'react-i18next';
import type { HertzBeatTraceDisplay } from '@/platform/perses';
import type { TraceSpanPage, TraceSpanRow, TraceLoad } from '../model/explore-trace-analytics';
import { TraceAnalyticsState, TraceCoverage } from './explore-trace-analytics-state';
import styles from './explore-trace-population.module.css';
type Props = {
  load: TraceLoad<TraceSpanPage>;
  retry: () => void;
  display: HertzBeatTraceDisplay;
  onReorder?: (order: HertzBeatTraceDisplay['columns']) => void;
  onPage: ((page: number, pageSize?: number) => void) | undefined;
  onOpen: ((row: TraceSpanRow) => void) | undefined;
  timeZone: string | undefined;
};
export function ExploreSpanTable({ load, retry, display, onReorder, onPage, onOpen, timeZone }: Props) {
  const { t } = useTranslation(),
    result = ['permission', 'idle'].includes(load.state) ? undefined : load.data,
    data = result?.state === 'ready' ? result.data : null;
  const paging = useSpanPagination(data, load.state === 'ready' ? onPage : undefined);
  return (
    <div className={styles.result} data-trace-results tabIndex={-1}>
      <TraceAnalyticsState load={load} retry={retry} />
      {result && <TraceCoverage coverage={result.coverage} />}
      {data && (
        <>
          {!data.content.length && (
            <SignalEmptyState
              title={t('exploreTrace.analytics.empty')}
              hint={t('explore.recovery.traces')}
              reviewQueryLabel={t('explore.recovery.reviewQuery')}
            />
          )}
          <TraceSpanRows
            data={data}
            display={display}
            paletteMode="categorical"
            onReorder={onReorder}
            onOpen={onOpen}
            timeZone={timeZone}
            enabled={load.state === 'ready'}
          />
          <SpanPagination data={data} {...paging} />
        </>
      )}
    </div>
  );
}

type SpanRows = NonNullable<TraceSpanPage['data']>;
type PagingIntent = { index: number; size: number; control: 'size' | 'previous' | 'next' };

function useSpanPagination(data: SpanRows | null, change: Props['onPage']) {
  const footer = useRef<HTMLDivElement>(null);
  const pending = useRef<PagingIntent>();
  useLayoutEffect(() => {
    const intent = pending.current;
    const root = footer.current;
    if (!change || !data || !root || !intent || data.pageIndex !== intent.index || data.pageSize !== intent.size)
      return;
    pending.current = undefined;
    if (document.activeElement !== document.body && !root.contains(document.activeElement)) return;
    const target =
      root.querySelector<HTMLElement>(`[data-page-action="${intent.control}"]:enabled`) ??
      root.querySelector<HTMLElement>('button:enabled, select:enabled');
    target?.focus({ preventScroll: true });
  }, [data, change]);
  function onPage(index: number, size?: number) {
    if (!data || !change) return;
    pending.current = {
      index,
      size: size ?? data.pageSize,
      control: size !== undefined ? 'size' : index > data.pageIndex ? 'next' : 'previous'
    };
    change(index, size);
  }
  return { footer, onPage: change ? onPage : undefined };
}

function SpanPagination({
  data,
  onPage,
  footer
}: {
  data: SpanRows;
  onPage: Props['onPage'];
  footer: RefObject<HTMLDivElement>;
}) {
  const { t, i18n } = useTranslation();
  const start = data.pageIndex * data.pageSize;
  const range = data.content.length ? `${start + 1}–${start + data.content.length}` : '0';
  const sizes = [...new Set([20, 50, 100, data.pageSize])].sort((a, b) => a - b);
  return (
    <div className={styles.footer} ref={footer}>
      <span>
        {range} / {data.totalElements.toLocaleString(i18n.language)}
      </span>
      <label className={styles.pageSize}>
        {t('exploreTrace.resultTools.rowsPerPage')}
        <select
          data-page-action="size"
          value={data.pageSize}
          disabled={!onPage}
          onChange={event => onPage?.(0, Number(event.currentTarget.value))}
        >
          {sizes.map(size => (
            <option key={size} value={size}>
              {size}
            </option>
          ))}
        </select>
      </label>
      <div className={styles.pageActions}>
        <Button
          data-page-action="previous"
          disabled={!onPage || data.pageIndex === 0}
          onClick={() => onPage?.(data.pageIndex - 1)}
        >
          {t('explore.perses.previousPage')}
        </Button>
        <Button
          data-page-action="next"
          disabled={!onPage || start + data.pageSize >= data.totalElements}
          onClick={() => onPage?.(data.pageIndex + 1)}
        >
          {t('explore.perses.nextPage')}
        </Button>
      </div>
    </div>
  );
}
