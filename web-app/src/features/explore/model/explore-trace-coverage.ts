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

import type { TraceHistogram, TraceLoad } from './explore-trace-analytics';

type Evidence = Pick<TraceHistogram, 'population' | 'window' | 'coverage' | 'state'>;
type Scan = TraceLoad<Evidence>;

function bounded(load?: Scan) {
  if (load?.state !== 'ready' || load.data?.state !== 'ready') return;
  const { window, population, coverage } = load.data;
  if (coverage?.mode !== 'bounded') return;
  return { window, population, coverage };
}

function sameScan(left: ReturnType<typeof bounded>, right: ReturnType<typeof bounded>) {
  if (!left || !right) return false;
  const a = left.coverage,
    b = right.coverage;
  return (
    left.population === right.population &&
    left.window.start === right.window.start &&
    left.window.end === right.window.end &&
    left.window.endExclusive === right.window.endExclusive &&
    a.rowLimit === b.rowLimit &&
    a.scannedRows === b.scannedRows &&
    a.truncated === b.truncated
  );
}

// The table stays visible when facets are hidden. A collapsed trend still exposes its counts.
export function sharedTraceCoverage(facets: Scan, histogram: Scan, visibleTable?: Scan) {
  const field = bounded(facets),
    trend = bounded(histogram),
    table = bounded(visibleTable);
  return {
    facets: sameScan(field, table) || sameScan(field, trend),
    trend: sameScan(trend, table)
  };
}
