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

export const metricScalarNames = [
  'round',
  'ceil',
  'floor',
  'clamp_min',
  'clamp_max',
  'cutoff_min',
  'cutoff_max'
] as const;
type MetricScalarName = (typeof metricScalarNames)[number];
export type MetricScalarCall =
  { name: 'ceil' | 'floor' } | { name: Exclude<MetricScalarName, 'ceil' | 'floor'>; parameter: number };

export function isMetricScalar(name: string): name is MetricScalarName {
  return metricScalarNames.some(candidate => candidate === name);
}

export function metricScalarValue(call: MetricScalarCall, value: number) {
  switch (call.name) {
    case 'ceil':
      return Math.ceil(value);
    case 'floor':
      return Math.floor(value);
    case 'round':
      return roundDecimal(value, call.parameter);
    case 'clamp_min':
      return Number.isNaN(value) ? call.parameter : Math.max(value, call.parameter);
    case 'clamp_max':
      return Number.isNaN(value) ? call.parameter : Math.min(value, call.parameter);
    case 'cutoff_min':
      return value < call.parameter ? NaN : value;
    case 'cutoff_max':
      return value > call.parameter ? NaN : value;
  }
}

// Round the reported decimal digits, including ties away from zero. Scaling binary floats loses ties such as 1.005.
function roundDecimal(value: number, places: number) {
  if (!Number.isFinite(value) || value === 0) return value;
  const [mantissa, exponent] = Math.abs(value).toExponential().split('e');
  const digits = mantissa!.replace('.', '');
  const keep = Number(exponent) + places + 1;
  if (keep >= digits.length) return value;
  if (keep < 0) return 0;
  const rounded = BigInt(digits.slice(0, keep) || '0') + (digits[keep]! >= '5' ? 1n : 0n);
  return rounded === 0n ? 0 : Math.sign(value) * Number(`${rounded}e${-places}`);
}
