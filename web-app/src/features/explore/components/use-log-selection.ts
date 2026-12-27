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

import { useReturnedLogRow } from './use-log-return-focus';
import type { LogInspectorAnalysisControls } from '../model/explore-log-inspector-analysis';
import { useCallback, useMemo, useRef, useState } from 'react';
import { orderHertzBeatLogRowsForPerses } from '@/platform/perses';
import type { LogRow } from '../model/explore-signal-contract';

type LogSelection = { identity: string; row: LogRow; at: number; source: string | undefined };

function resolveSelection(rows: LogRow[], selection: LogSelection | undefined, live: boolean | undefined) {
  const index = rows.findIndex(row => row === selection?.row);
  // Keep an inspected live record even if the bounded buffer evicts it.
  return { selectedIndex: index >= 0 ? index : undefined, selectedRow: live ? selection?.row : rows[index] };
}

export function useLogSelection(
  rows: LogRow[],
  runtimeIdentity: string,
  evidenceCurrent: boolean,
  sort: 'newest' | 'oldest' | 'preserve',
  onSelectionChange?: () => void,
  retainLiveSnapshot?: boolean,
  recordSources?: readonly (string | undefined)[]
) {
  const hostRef = useRef<HTMLDivElement>(null);
  const orderedRows = useMemo(
    () => (sort === 'preserve' ? rows : orderHertzBeatLogRowsForPerses(rows, sort)),
    [rows, sort]
  );
  useReturnedLogRow(hostRef, orderedRows, evidenceCurrent);
  const [selection, setSelection] = useState<LogSelection>();
  const currentSelection =
    selection?.identity === runtimeIdentity && (rows.length > 0 || retainLiveSnapshot) ? selection : undefined;
  // Drop stale snapshots before rendering a cleared stream or another authority scope.
  if (selection && !currentSelection) setSelection(undefined);
  const { selectedRow, selectedIndex } = resolveSelection(orderedRows, currentSelection, retainLiveSnapshot);
  const selectRow = useCallback(
    (index: number) => {
      const row = orderedRows[index];
      if (evidenceCurrent && row) {
        onSelectionChange?.();
        // Sorting can move a row, and equal JS numbers can have distinct original JSON tokens.
        const source = recordSources?.[rows.indexOf(row)];
        setSelection({ identity: runtimeIdentity, row, at: Date.now(), source });
      }
    },
    [evidenceCurrent, orderedRows, runtimeIdentity, onSelectionChange, rows, recordSources]
  );
  const closeInspector = useCallback(
    (restoreFocus = true) => {
      const trigger = hostRef.current?.querySelector<HTMLElement>(`[data-log-index="${selectedIndex ?? -1}"]`);
      setSelection(undefined);
      if (restoreFocus) queueMicrotask(() => trigger?.focus());
    },
    [selectedIndex]
  );
  return {
    hostRef,
    orderedRows,
    selectedIndex,
    selectedRow,
    selectedAt: currentSelection?.at,
    selectedRecordSource: selectedRow ? currentSelection?.source : undefined,
    selectRow,
    closeInspector
  };
}

export function inspectorAnalysisControls(
  props: LogInspectorAnalysisControls & { evidenceCurrent: boolean },
  close: (restoreFocus?: boolean) => void
): LogInspectorAnalysisControls {
  return {
    logAnalysisDisabledReason: props.logAnalysisDisabledReason,
    onAnalyzeLogField: props.onAnalyzeLogField
      ? (target, intent) => {
          if (!props.evidenceCurrent || !props.onAnalyzeLogField?.(target, intent)) return false;
          close(false);
          return true;
        }
      : undefined
  };
}
