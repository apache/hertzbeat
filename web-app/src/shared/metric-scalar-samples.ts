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

// The PromQL wire format distinguishes a reported NaN from a malformed JSON null.
export function scalarMetricSamples(
  points: unknown[][],
  datasource: string | null,
  fieldType: string | null | undefined,
  valueIndex = 1,
  rollupGapStarts?: string,
  timeIndex = 0
): { points: unknown[][]; allowsGaps?: boolean } | undefined {
  if (datasource === 'greptime-sql' && fieldType === 'number' && rollupGapStarts !== undefined)
    return bucketSamples(points, rollupGapStarts, timeIndex, valueIndex);
  if (fieldType !== 'number' || datasource !== 'Greptime-promql' || !points.some(row => row[valueIndex] === 'NaN'))
    return { points };
  if (points.some(row => row[valueIndex] === null)) return undefined;
  const normalized = points.map(row => {
    if (row[valueIndex] !== 'NaN') return row;
    const sample = [...row];
    sample[valueIndex] = null;
    return sample;
  });
  return { allowsGaps: true, points: normalized };
}

// Greptime returns measured points and the first missing bucket in each interior gap separately.
function bucketSamples(points: unknown[][], gapStarts: string, timeIndex: number, valueIndex: number) {
  const gaps = gapStarts.split(',').map(Number);
  if (gaps.length >= points.length || gaps.some(gap => !Number.isSafeInteger(gap) || gap <= 0)) return undefined;
  const result: unknown[][] = [];
  let previous = -Infinity;
  let index = 0;
  for (const row of points) {
    const tick = row[timeIndex];
    const value = row[valueIndex];
    if (!observedTick(tick, previous) || typeof value !== 'number' || !Number.isFinite(value)) return undefined;
    const missing = gaps[index];
    if (missing !== undefined && missing < tick) {
      if (!result.length || missing <= previous) return undefined;
      const marker = [...row];
      marker[timeIndex] = missing;
      marker[valueIndex] = null;
      result.push(marker);
      index++;
    }
    result.push(row);
    previous = tick;
  }
  return index === gaps.length ? { allowsGaps: true, points: result } : undefined;
}

function observedTick(tick: unknown, previous: number): tick is number {
  return typeof tick === 'number' && Number.isSafeInteger(tick) && tick > previous;
}

// Calendar edges come from the reader's civil-time zone rules and include the last right boundary.
export function metricBucketEdges(encoded?: string) {
  if (!encoded) return undefined;
  const edges = encoded.split(',').map(Number);
  return edges.length >= 2 && edges.every((edge, i) => Number.isSafeInteger(edge) && (i === 0 || edge > edges[i - 1]!))
    ? edges
    : undefined;
}
