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

const origins = { O: 'observed', H: 'last', L: 'linear', Z: 'zero', D: 'default_zero', M: 'mixed' } as const;
export type SampleOrigin = (typeof origins)[keyof typeof origins];
export type SampleOrigins = Record<number, SampleOrigin>;

export function readSampleOrigins(
  encoded: string | undefined,
  rows: unknown[][],
  timeIndex = 0
): SampleOrigins | undefined {
  if (encoded === undefined) return undefined;
  if (encoded.length !== rows.length) throw new Error('Invalid interpolation sample origins');
  const result: SampleOrigins = {};
  for (const [index, row] of rows.entries()) {
    const time = row[timeIndex];
    const origin = origins[encoded[index] as keyof typeof origins];
    if (typeof time !== 'number' || !Number.isSafeInteger(time) || !origin || time in result)
      throw new Error('Invalid interpolation sample origin');
    result[time] = origin;
  }
  return result;
}

export function shiftSampleOrigins(
  values: SampleOrigins | undefined,
  milliseconds: number,
  inside?: (timestamp: number) => boolean
): SampleOrigins | undefined {
  if (!values || (!milliseconds && !inside)) return values;
  const projected: SampleOrigins = {};
  for (const [key, origin] of Object.entries(values)) {
    const timestamp = Number(key);
    if (!inside || inside(timestamp)) projected[timestamp + milliseconds] = origin;
  }
  return projected;
}

export function joinSampleOrigins(parts: (SampleOrigins | undefined)[]): SampleOrigins | undefined | false {
  if (parts.every(part => part === undefined)) return undefined;
  const merged: SampleOrigins = {};
  for (const part of parts) {
    if (!part) return false;
    for (const [key, origin] of Object.entries(part)) {
      const time = Number(key);
      if (merged[time] !== undefined && merged[time] !== origin) return false;
      merged[time] = origin;
    }
  }
  return merged;
}
