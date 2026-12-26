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

import { useMemo } from 'react';
import { spanDuration } from './span-duration';
import { TraceHttpStatus } from './trace-http-status';
import { TraceExecutionBar } from './trace-execution-bar';
import { TracePaletteMark, TraceServiceLabel, type TracePaletteMode } from './trace-palette-mark';
import { SignalResultTable } from './signal-result-table';
import { useTranslation } from 'react-i18next';
import type { HertzBeatTraceColumn, HertzBeatTraceDisplay } from './perses-trace-display';
import type { TraceSpanPage, TraceSpanRow } from '../datasource/hertzbeat-trace-analytics-schema';
import { spanColumn } from './trace-span-column-label';
import styles from './trace-analytics-table.module.css';
function exactTime(value: string) {
  const nanos = BigInt(value),
    fraction = (nanos % 1_000_000_000n).toString().padStart(9, '0');
  return new Date(Number(nanos / 1_000_000n)).toISOString().replace(/\.\d{3}Z$/u, `.${fraction}Z`);
}

function spanTimeFormats(locale: string, timeZone?: string) {
  const options: Intl.DateTimeFormatOptions = {
    timeZone,
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    fractionalSecondDigits: 3,
    hourCycle: 'h23'
  };
  return {
    short: new Intl.DateTimeFormat(locale, options),
    full: new Intl.DateTimeFormat(locale, { ...options, year: 'numeric', timeZoneName: 'short' })
  };
}

type Props = {
  display: HertzBeatTraceDisplay;
  paletteMode?: TracePaletteMode | undefined;
  onOpen?: ((row: TraceSpanRow) => void) | undefined;
  onReorder?: ((order: HertzBeatTraceColumn[]) => void) | undefined;
  timeZone?: string | undefined;
  data: NonNullable<TraceSpanPage['data']>;
  enabled: boolean;
};

export function TraceSpanRows({ data, display, paletteMode, onOpen, onReorder, timeZone, enabled }: Props) {
  const { t, i18n } = useTranslation();
  const formats = useMemo(() => spanTimeFormats(i18n.language, timeZone), [i18n.language, timeZone]);
  const serviceVisible = display.columns.includes('service');
  return (
    <div className={styles.scroll} data-span-scroll>
      <SignalResultTable
        columns={display.columns.map(id => spanColumn(id, data.sort, t))}
        onReorder={onReorder}
        widthControls={display.columnControls}
        editable={Boolean(onReorder)}
        className={styles.table}
        data-span-table
        data-density={display.density}
        aria-label={t('exploreTrace.analytics.matched_spans')}
      >
        <tbody>
          {data.content.map(row => (
            <SignalResultTable.Row
              key={`${row.traceId}/${row.spanId}`}
              data-openable={Boolean(onOpen && enabled) || undefined}
              onClick={event => {
                if (!onOpen || !enabled || window.getSelection()?.isCollapsed === false) return;
                const control = event.target instanceof Element ? event.target.closest('button, a, [tabindex]') : null;
                if (control && event.currentTarget.contains(control)) return;
                // Give the inspector a stable trigger to restore when a plain cell opens it.
                event.currentTarget.querySelector<HTMLButtonElement>('td[data-column-id="traceName"] button')?.focus({
                  preventScroll: true
                });
                onOpen(row);
              }}
            >
              {display.columns.map(column => (
                <td key={column} data-column-id={column}>
                  <SpanCell column={column} row={row} {...{ paletteMode, enabled, onOpen, formats, serviceVisible }} />
                </td>
              ))}
            </SignalResultTable.Row>
          ))}
        </tbody>
      </SignalResultTable>
    </div>
  );
}

function ObservedTime({ row, formats }: { row: TraceSpanRow; formats: ReturnType<typeof spanTimeFormats> }) {
  const date = Number(BigInt(row.startTimeUnixNano) / 1_000_000n);
  const full = formats.full.format(date);
  return (
    <time dateTime={exactTime(row.startTimeUnixNano)} title={full} aria-label={full}>
      {formats.short.format(date)}
    </time>
  );
}
function SpanCell({
  row,
  column,
  paletteMode,
  enabled,
  onOpen,
  formats,
  serviceVisible
}: Pick<Props, 'paletteMode' | 'enabled' | 'onOpen'> & {
  formats: ReturnType<typeof spanTimeFormats>;
  serviceVisible: boolean;
  row: TraceSpanRow;
  column: HertzBeatTraceColumn;
}) {
  switch (column) {
    case 'traceName':
      return <SpanOperation row={row} {...{ onOpen, enabled, paletteMode, serviceVisible }} />;
    case 'httpMethod':
      return row.display?.httpMethod ?? '—';
    case 'httpStatus':
      return <TraceHttpStatus value={row.display?.httpStatus} />;
    case 'execution':
      return <TraceExecutionBar row={row} mode={paletteMode} />;
    case 'startTime':
      return <ObservedTime row={row} formats={formats} />;
    case 'duration':
      return row.durationNanos === null ? (
        '—'
      ) : (
        <span title={row.durationNanos + ' ns'}>{spanDuration(row.durationNanos)}</span>
      );
    case 'service':
      return <TraceServiceLabel value={row.serviceName} mode={paletteMode} />;
    default:
      return <SpanIdentity row={row} column={column} />;
  }
}

function SpanOperation({
  row,
  onOpen,
  enabled,
  paletteMode,
  serviceVisible
}: Pick<Props, 'onOpen' | 'enabled' | 'paletteMode'> & { row: TraceSpanRow; serviceVisible: boolean }) {
  const name = row.operationName ?? '—';
  return (
    <span title={row.operationName ?? undefined}>
      {!serviceVisible && <TracePaletteMark value={row.serviceName} mode={paletteMode} />}
      {onOpen ? (
        <button disabled={!enabled} onClick={() => onOpen(row)}>
          {name}
        </button>
      ) : (
        name
      )}
    </span>
  );
}

function SpanIdentity({ row, column }: { row: TraceSpanRow; column: 'traceId' | 'spanCount' | 'errorCount' }) {
  if (column === 'traceId') return <code title={row.traceId}>{row.traceId}</code>;
  return column === 'spanCount' || row.status === 'ERROR' ? '1' : '0';
}
