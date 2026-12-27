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

export const metricDisplayUnits = ['auto', 'source', 'ms', 's', 'B', 'KiB', 'MiB'] as const;
export type MetricDisplayUnit = (typeof metricDisplayUnits)[number];

const timeScale: Record<string, number> = {
  nanoseconds: 1e-9,
  microseconds: 1e-6,
  milliseconds: 0.001,
  seconds: 1,
  minutes: 60,
  hours: 3600,
  days: 86400,
  weeks: 604800
};
const percentScale: Record<string, number> = { percent: 1, 'percent-decimal': 100, '%': 100 };
const sizeScale: Record<string, number> = { bytes: 8, decbytes: 8, bits: 1, decbits: 1 };

const aliases: Record<string, string> = {
  '%': 'percent',
  ms: 'milliseconds',
  s: 'seconds',
  us: 'microseconds',
  µs: 'microseconds',
  ns: 'nanoseconds',
  min: 'minutes',
  h: 'hours',
  B: 'bytes',
  By: 'bytes',
  bit: 'bits'
};
const scaleFamilies = [timeScale, percentScale, sizeScale];

export function sourceFormat(unit?: string) {
  if (!unit) return undefined;
  if (Object.hasOwn(aliases, unit)) return aliases[unit];
  return scaleFamilies.some(family => Object.hasOwn(family, unit)) ? unit : undefined;
}

export function displayScale(source: string, target: string) {
  if (source === target) return 1;
  for (const family of scaleFamilies) {
    if (Object.hasOwn(family, source) && Object.hasOwn(family, target)) return family[source]! / family[target]!;
  }
  return undefined;
}

const bytePrefixes: Record<string, number> = {
  KiBy: 1024,
  KiB: 1024,
  MiBy: 1024 ** 2,
  MiB: 1024 ** 2,
  GiBy: 1024 ** 3,
  GiB: 1024 ** 3
};

function unitFactor(unit: string | undefined, target: Exclude<MetricDisplayUnit, 'auto' | 'source'>) {
  if (!unit) return undefined;
  const format = sourceFormat(unit);
  if (target === 'ms' || target === 's')
    return format === undefined ? undefined : displayScale(format, target === 's' ? 'seconds' : 'milliseconds');
  const bytes = Object.hasOwn(bytePrefixes, unit) ? bytePrefixes[unit] : displayScale(format ?? '', 'bytes');
  return bytes === undefined ? undefined : bytes / (bytePrefixes[target] ?? 1);
}

// Uniform split axes and saved numeric bounds share a single reported scale.
export function metricDisplayScale(units: readonly (string | undefined)[], target: MetricDisplayUnit) {
  if (target === 'auto' || target === 'source') return 1;
  const factors = new Set(units.map(unit => unitFactor(unit, target)));
  return factors.size === 1 ? factors.values().next().value : undefined;
}
