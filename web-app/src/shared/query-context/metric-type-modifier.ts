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

export type MetricTypeModifier = 'as_count' | 'as_rate' | 'weighted';

export const automaticWeightedPrefix = 'rollup_auto_weighted_v1:';
export const weightedPrefix = 'rollup_weighted_v1:';

export function metricTypeExpression(text: string) {
  const call = /^(as_count|as_rate|weighted)\s*\(\s*([a-z])\s*\)/u.exec(text);
  if (call) return { modifier: call[1] as MetricTypeModifier, source: call[2]!, length: call[0].length };
  const method = /^([a-z])\s*\.\s*(as_count|as_rate|weighted)\s*\(\s*\)/u.exec(text);
  return method
    ? { modifier: method[2] as MetricTypeModifier, source: method[1]!, length: method[0].length }
    : undefined;
}

export function metricTypeControl(modifier: MetricTypeModifier, temporal = 'raw') {
  if (modifier === 'weighted') return `${weightedPrefix}${temporal}` as const;
  return `rollup_type_v1:${modifier}:${temporal}` as const;
}

export function metricTypeTemporal(control: string) {
  return /^rollup_type_v1:(?:as_count|as_rate):(.+)$/u.exec(control)?.[1];
}
