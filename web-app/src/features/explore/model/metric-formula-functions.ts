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

import { metricSeriesNames } from '@/shared/query-context/metric-series-function';
import { metricScalarNames } from '@/shared/query-context/metric-scalar-function';
import { elapsedMetricShifts } from '@/shared/query-context/metric-time-function';
import { parseMetricFormula } from '@/platform/perses';

export function metricFormulaOptions(operand: string) {
  return metricFunctions.map(name => {
    const expression = wrapMetricFunction(name, operand);
    return { name, expression, disabled: !canWrapMetricFunction(expression) };
  });
}

const metricFunctions = [
  'abs',
  'log2',
  'log10',
  'pow',
  'minimum',
  'maximum',
  'top',
  'bottom10_min',
  'anomalies',
  'outliers',
  'forecast',
  'fill',
  'default_zero',
  'as_count',
  'as_rate',
  'weighted',
  ...metricScalarNames,
  ...metricSeriesNames,
  ...Object.keys(elapsedMetricShifts),
  'calendar_shift'
] as const;

function canWrapMetricFunction(expression: string) {
  try {
    parseMetricFormula(expression);
    return true;
  } catch {
    return false;
  }
}

function wrapMetricFunction(name: string, expression: string) {
  const argumentsByName: Record<string, string> = {
    anomalies: ", 'basic', 2",
    forecast: ", 'linear', 2",
    fill: ", 'linear', 300",
    outliers: ", 'dbscan', 3",
    top: ", 5, 'mean', 'desc'",
    timeshift: ', -3600',
    calendar_shift: ', "-1mo", "UTC"',
    pow: ', 2',
    minimum: ', 0',
    maximum: ', 0',
    round: ', 0',
    clamp_min: ', 0',
    clamp_max: ', 0',
    cutoff_min: ', 0',
    cutoff_max: ', 0'
  };
  return `${name}(${expression}${argumentsByName[name] ?? ''})`;
}
