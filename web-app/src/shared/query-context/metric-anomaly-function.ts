/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

export type MetricAnomalies =
  | { algorithm: 'basic'; bounds: number }
  | { algorithm: 'agile' | 'robust'; bounds: number; seasonality: 'hourly' | 'daily' | 'weekly' };

export type AnomalyEdge = 'lower' | 'upper';
export type AnomalyBand = { pair: string; edge: AnomalyEdge };

const call =
  /^anomalies\s*\(\s*([a-z])\s*,\s*(['"])(basic|agile|robust)\2\s*,\s*((?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?)\s*(?:,\s*seasonality\s*=\s*(['"])(hourly|daily|weekly)\5\s*)?\)$/u;

export function parseMetricAnomalies(expression: string): { source: string; anomalies: MetricAnomalies } | undefined {
  const match = call.exec(expression.trim());
  if (!match) return;
  const bounds = Number(match[4]);
  if (!Number.isFinite(bounds) || bounds <= 0) return;
  const source = match[1]!;
  if (match[3] === 'basic') return match[6] ? undefined : { source, anomalies: { algorithm: 'basic', bounds } };
  const algorithm = match[3] === 'agile' ? 'agile' : 'robust';
  const seasonality = match[6] === 'hourly' || match[6] === 'daily' ? match[6] : 'weekly';
  return { source, anomalies: { algorithm, bounds, seasonality } };
}
