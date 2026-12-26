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

import { COMPACT_DENSITY_FACTOR } from '@mui/x-data-grid';
import { jaJP, ptBR, zhCN, zhTW } from '@mui/x-data-grid/locales';
import { ItemActionsProvider, SelectionProvider } from '@perses-dev/components';
import { DataTable, type TraceTableData } from '@perses-dev/trace-table-plugin';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import visualTokens from '@/shared/theme/visual-tokens.json';
import { traceTableColumns } from './perses-trace-table-columns';
import { traceDisplayColumns } from './perses-trace-display-columns';
import type { HertzBeatTraceColumn } from './perses-trace-display';
import type { TraceTableHost } from './perses-trace-table-model';
import styles from './perses-trace-table.module.css';

// DataGrid scales headers and rows together. Reserve 28 px for the resize
// handles in Explore while retaining the compact dashboard's native density.
const resizableHeader = Math.ceil(visualTokens.length['control-height-sm'] / COMPACT_DENSITY_FACTOR);

function tableSizes(display: TraceTableHost['display']) {
  if (!display) return {};
  if (display.density !== 'compact') return { rowHeight: 46, columnHeaderHeight: 36 };
  return { rowHeight: 36, columnHeaderHeight: display.columnControls ? resizableHeader : 36 };
}

const gridLanguages: Partial<Record<string, typeof zhCN>> = {
  'ja-jp': jaJP,
  'pt-br': ptBR,
  'zh-cn': zhCN,
  'zh-tw': zhTW
};

export function HertzBeatTraceTableAdapter(props: TraceTableHost & { data: TraceTableData }) {
  const { t, i18n } = useTranslation();
  const localeText = gridLanguages[i18n.language?.toLowerCase()]?.components.MuiDataGrid.defaultProps.localeText;
  const { rows, links, unavailableLinks, onNavigate } = props;
  const [preview, setPreview] = useState<{ column: HertzBeatTraceColumn; width: number }>();
  const columns = useMemo(
    () => traceTableColumns({ rows, links, unavailableLinks, onNavigate }, t),
    [rows, links, unavailableLinks, onNavigate, t]
  );
  const result = useMemo(
    () => [
      {
        definition: {
          kind: 'TraceQuery' as const,
          spec: { plugin: { kind: 'HertzBeatSnapshotTraceQuery', spec: {} } }
        },
        data: props.data
      }
    ],
    [props.data]
  );
  return (
    <div
      className={styles.table}
      data-density={props.display?.density}
      aria-label={t('explore.perses.traceTable.scrollHint')}
      tabIndex={0}
    >
      <SelectionProvider>
        <ItemActionsProvider>
          <DataTable
            result={result}
            options={{}}
            gridPresentation={{
              ...tableSizes(props.display),
              ...(localeText && { localeText })
            }}
            {...(props.display && {
              displayColumns: traceDisplayColumns(props, props.display, t, {
                preview,
                onPreview: (column, width) => setPreview(width == null ? undefined : { column, width })
              })
            })}
            density={props.display?.density === 'compact' ? 'compact' : 'standard'}
            columnOverrides={columns}
            {...(props.serverPagination ? { serverPagination: props.serverPagination } : {})}
          />
        </ItemActionsProvider>
      </SelectionProvider>
    </div>
  );
}
