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
import { useTranslation } from 'react-i18next';
import { DataTable, type DataTableProps } from '@perses-dev/trace-table-plugin';
import type { QueryDefinition } from '@perses-dev/spec';
import { resolveLogRowHeight } from '../logs/log-view';
import { HertzBeatLogsTableAdapter } from './hertzbeat-logs-table-adapter';
import type { HertzBeatLogTableDisplay } from './perses-log-display';
import type { HertzBeatTraceDisplay } from './perses-trace-display';
import type { TraceTableHost } from './perses-trace-table-model';
import { traceDisplayColumns } from './perses-trace-display-columns';

export type DashboardTableProjection =
  | { kind: 'logs'; display: HertzBeatLogTableDisplay }
  | { kind: 'traces'; rows: TraceTableHost['rows']; display: HertzBeatTraceDisplay };

export function DashboardTableDisplay({
  table,
  spec,
  title,
  results,
  children
}: {
  table: DashboardTableProjection | undefined;
  spec: Record<string, unknown>;
  title: string;
  results: { definition: QueryDefinition; data: unknown }[];
  children: ReactNode;
}) {
  const { t } = useTranslation();
  if (!table) return children;
  if (table.kind === 'logs') {
    const { display } = table;
    return (
      <HertzBeatLogsTableAdapter
        ariaLabel={title}
        columns={display.columns}
        timeZone={display.timeZone}
        showTime={display.showTime}
        showContent={display.showContent}
        rowHeight={resolveLogRowHeight(display)}
        contentDisplay={display.contentDisplay}
        standardizeHeaders={display.standardizeHeaders}
      >
        {children}
      </HertzBeatLogsTableAdapter>
    );
  }
  const columns = traceDisplayColumns(table, table.display, t);
  // A configured trace link or palette uses the plugin's native name cell.
  const displayColumns = columns.map(col =>
    col.field === 'name' && (spec.links || spec.visual)
      ? { field: col.field, headerName: col.headerName ?? col.field }
      : col
  );
  return (
    <DataTable
      options={spec}
      result={results as DataTableProps['result']}
      displayColumns={displayColumns}
      density={table.display.density === 'compact' ? 'compact' : 'standard'}
    />
  );
}
