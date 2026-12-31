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

import { useTimeZone } from '@perses-dev/components';
import { formatShortLocalTime } from '@/shared/time';
import { useGridApiContext } from '@mui/x-data-grid';
import { ColumnDragHandle } from './hertzbeat-log-column-drag';
import { ColumnResizeHandle } from './hertzbeat-log-column-controls';
import type { HertzBeatTraceColumn, HertzBeatTraceDisplay } from './perses-trace-display';
import type { TFunction } from 'i18next';
import type { TraceEvidence } from '@/shared/trace-evidence';
import { traceName, type TraceTableHost } from './perses-trace-table-model';
import styles from './perses-trace-table.module.css';

export function TraceObservedTime({ timestamp }: { timestamp: number }) {
  const { timeZone } = useTimeZone();
  const iso = new Date(timestamp).toISOString();
  return (
    <time dateTime={iso} title={iso}>
      {formatShortLocalTime(timestamp, {
        milliseconds: true,
        date: true,
        timeZone: timeZone === 'local' ? undefined : timeZone
      })}
    </time>
  );
}

export function TraceNameCell({
  row,
  host,
  focused,
  t
}: {
  row: TraceEvidence;
  host: TraceTableHost;
  focused: boolean;
  t: TFunction;
}) {
  const href = host.links?.[row.traceId];
  const label = traceName(row, t);
  const operation =
    (row.rootState === 'unique' ? row.rootSpanName : row.representativeSpan.spanName) ||
    t('explore.perses.traceTable.unnamedSpan');
  const metadata = host.unavailableLinks?.[row.traceId] ?? traceMetadata(row, t);
  return (
    <div className={styles.name}>
      {href ? (
        <a
          href={href}
          tabIndex={focused ? 0 : -1}
          title={label + ' · ' + row.traceId}
          aria-label={t('explore.perses.traceTable.investigate', { name: label, traceId: row.traceId })}
          onClick={event => {
            if (
              host.onNavigate &&
              event.button === 0 &&
              !event.metaKey &&
              !event.ctrlKey &&
              !event.shiftKey &&
              !event.altKey
            ) {
              event.preventDefault();
              host.onNavigate(href);
            }
          }}
        >
          {operation}
        </a>
      ) : (
        <span title={label + ' · ' + row.traceId}>{operation}</span>
      )}
      <span className={styles.meta} title={metadata}>
        {metadata}
      </span>
    </div>
  );
}

function traceMetadata(row: TraceEvidence, t: TFunction) {
  const structural =
    row.rootState === 'unique'
      ? []
      : [
          t('explore.perses.traceTable.representative'),
          t('explore.perses.traceTable.' + row.rootState, { count: row.rootSpanCount })
        ];
  const services = Object.entries(row.serviceStats).map(([name, stat]) => name + ' (' + stat.spanCount + ')');
  if (row.unattributedServiceStats)
    services.push(t('explore.perses.traceTable.unattributed', { count: row.unattributedServiceStats.spanCount }));
  return [...structural, ...services].join(' · ');
}

export function TraceCounts({ row, t }: { row: TraceEvidence; t: TFunction }) {
  const errors = row.errorSpanCount > 0 ? t('exploreTrace.analytics.errorCount', { count: row.errorSpanCount }) : null;
  return (
    <div className={styles.name}>
      <span title={String(row.spanCount)}>{row.spanCount}</span>
      {errors && (
        <span className={styles.error} title={errors}>
          {errors}
        </span>
      )}
    </div>
  );
}

export function TraceColumnHeader({
  column,
  field,
  columns,
  label,
  controls,
  onPreview,
  t
}: {
  column: HertzBeatTraceColumn;
  field: string;
  columns: HertzBeatTraceColumn[];
  label: string;
  controls: NonNullable<HertzBeatTraceDisplay['columnControls']>;
  onPreview: (width: number | undefined) => void;
  t: TFunction;
}) {
  const api = useGridApiContext();
  const index = columns.indexOf(column);
  const move = (target: number, after: boolean) => {
    if (target < 0 || target >= columns.length || target === index) return;
    const insertion = target + Number(after) - Number(index < target);
    if (insertion === index) return;
    const next = columns.filter(key => key !== column);
    next.splice(insertion, 0, column);
    controls.onReorder(next);
  };
  const autoSize = async () => {
    await api.current.autosizeColumns({ columns: [field], disableColumnVirtualization: false });
    return api.current.getColumn(field).computedWidth;
  };
  return (
    <>
      <ColumnDragHandle
        id={column}
        label={label}
        hint={t('explore.logColumns.reorderHint')}
        onMove={(_, direction) => move(index + (direction === 'left' ? -1 : 1), direction === 'right')}
        onDrop={(_, target, after) =>
          move(
            columns.findIndex(key => key === target),
            after
          )
        }
      />
      <span className={styles.label} title={label}>
        {label}
      </span>
      <ColumnResizeHandle
        label={t('explore.logColumns.resize', { field: label })}
        onPreview={onPreview}
        onCommit={width => controls.onResize(column, width)}
        onAutoSize={autoSize}
      />
    </>
  );
}
