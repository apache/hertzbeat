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

export type ForecastBand = 'estimate' | 'lower' | 'upper';
export type MetricForecast =
  | { algorithm: 'linear'; deviations: number }
  | { algorithm: 'seasonal'; deviations: number; seasonality: 'hourly' | 'daily' | 'weekly' };

const call =
  /^forecast\s*\(\s*([a-z])\s*,\s*(['"])(linear|seasonal)\2\s*,\s*((?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?)\s*(?:,\s*seasonality\s*=\s*(['"])(hourly|daily|weekly)\5\s*)?\)$/u;

export function parseMetricForecast(expression: string): { source: string; forecast: MetricForecast } | undefined {
  const match = call.exec(expression.trim());
  if (!match) return undefined;
  const deviations = Number(match[4]);
  if (!Number.isFinite(deviations) || deviations < 1) return undefined;
  const source = match[1]!;
  if (match[3] === 'linear') return match[6] ? undefined : { source, forecast: { algorithm: 'linear', deviations } };
  const seasonality = match[6] === 'daily' || match[6] === 'weekly' ? match[6] : 'hourly';
  return { source, forecast: { algorithm: 'seasonal', deviations, seasonality } };
}
