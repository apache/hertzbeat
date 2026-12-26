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

type RedBuckets = {
  window: { start: number; end: number };
  resolutionSeconds: number;
  series: readonly unknown[];
};

/** Flow selects whole intervals whose starting timestamp is in the requested half-open window. */
export function redBucketWindow(red: RedBuckets) {
  const interval = red.resolutionSeconds * 1000;
  const boundary = (timestamp: number) => Math.ceil(timestamp / interval) * interval;
  return { from: boundary(red.window.start), to: boundary(red.window.end) };
}

// Never connect two samples across an absent bucket or a missing percentile.
export function redTrendDisplay(red: RedBuckets, points: readonly { timestamp: number }[]) {
  const sparse =
    points.length < 2 ||
    points.length < red.series.length ||
    points.some((point, i) => i > 0 && point.timestamp - points[i - 1]!.timestamp > red.resolutionSeconds * 1000);
  return sparse ? 'bar' : 'line';
}
