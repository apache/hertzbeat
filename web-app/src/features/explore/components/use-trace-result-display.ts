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

import {
  TRACE_COLUMNS,
  orderedSignalColumns,
  useSignalTableLayout,
  type HertzBeatTraceDisplay
} from '@/platform/perses';
import type { TraceExploreQuery } from '../model/explore-query';
import { DEFAULT_TRACE_VIEW, readTraceView } from '../model/explore-trace-view';

export function useTraceResultDisplay(
  query: TraceExploreQuery,
  controls: HertzBeatTraceDisplay['columnControls']
): HertzBeatTraceDisplay {
  const view = readTraceView(query.traceView) ?? DEFAULT_TRACE_VIEW;
  const structure = query.traceStructure !== undefined;
  const layout = useSignalTableLayout(structure ? 'traces.structure.list' : undefined, TRACE_COLUMNS);
  if (!structure) return controls ? { ...view, columnControls: controls } : view;
  // Structure queries exclude traceView; keep their presentation separate from the normal trace list.
  return {
    density: view.density,
    columns: orderedSignalColumns(view.columns, layout.order),
    columnControls: {
      widths: layout.widths,
      onResize: layout.resize,
      onReorder: layout.reorder
    }
  };
}
