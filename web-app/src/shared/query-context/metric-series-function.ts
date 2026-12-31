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

const metricRateNames = [
  'per_second',
  'per_minute',
  'per_hour',
  'dt',
  'diff',
  'monotonic_diff',
  'derivative',
  'throughput'
] as const;
export type MetricRateFunction = (typeof metricRateNames)[number];

export function isMetricRateFunction(name: string): name is MetricRateFunction {
  return metricRateNames.some(candidate => candidate === name);
}

const metricSmoothingNames = [
  'autosmooth',
  'ewma_1',
  'ewma_3',
  'ewma_5',
  'ewma_7',
  'ewma_10',
  'ewma',
  'ewma_20',
  'median',
  'median_3',
  'median_5',
  'median_7',
  'median_9'
] as const;

export function isMetricSmoothingFunction(name: string) {
  return metricSmoothingNames.some(candidate => candidate === name);
}

const regressionNames = ['robust_trend', 'trend_line', 'piecewise_constant'] as const;
export type MetricRegressionFunction = (typeof regressionNames)[number];

export function isMetricRegressionFunction(name: string): name is MetricRegressionFunction {
  return regressionNames.some(candidate => candidate === name);
}

const metricCountNames = ['count_nonzero', 'count_nonzero_finite', 'count_not_null'] as const;
export type MetricCountFunction = (typeof metricCountNames)[number];

export function isMetricCountFunction(name: string): name is MetricCountFunction {
  return metricCountNames.some(candidate => candidate === name);
}

export const metricSeriesNames = [
  'cumsum',
  'integral',
  'rollingavg_5',
  'rollingavg_13',
  'rollingavg_21',
  'rollingavg_29',
  ...metricRateNames,
  ...metricSmoothingNames,
  ...metricCountNames,
  ...regressionNames,
  'exclude_null'
] as const;
export type MetricSeriesFunction = (typeof metricSeriesNames)[number];

export function isMetricSeriesFunction(name: string): name is MetricSeriesFunction {
  return metricSeriesNames.some(candidate => candidate === name);
}
