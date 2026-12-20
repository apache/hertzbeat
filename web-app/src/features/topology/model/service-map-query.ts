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

import {
  serviceMapEvidenceOptions,
  serviceMapFacetKeys,
  type ServiceMapDisplay
} from '@/shared/navigation/service-map-panel';

export const serviceMapDisplayKeys = [...serviceMapFacetKeys, 'search', 'groupBy'] as const;
export type DisplayOptions = Pick<ServiceMapDisplay, (typeof serviceMapDisplayKeys)[number]>;
const choices = { ...serviceMapEvidenceOptions, groupBy: ['team', 'application'] } as const;
export function readMapDisplay(params: URLSearchParams): DisplayOptions | undefined {
  const result: DisplayOptions = {};
  for (const key of serviceMapDisplayKeys) {
    if (!params.has(key)) continue;
    const value = params.get(key)!;
    if (params.getAll(key).length > 1 || !value.trim() || Array.from(value).length > 128 || /\p{Cc}/u.test(value))
      return;
    if (key in choices && !(choices[key as keyof typeof choices] as readonly string[]).includes(value)) return;
    Object.assign(result, { [key]: value });
  }
  return result;
}
export function mapDisplayFields(display: { [K in keyof DisplayOptions]?: DisplayOptions[K] | undefined }) {
  return Object.fromEntries(
    serviceMapDisplayKeys.flatMap(key => (display[key] !== undefined ? [[key, display[key]]] : []))
  ) as DisplayOptions;
}

export function writeMapDisplay(params: URLSearchParams, display: DisplayOptions) {
  for (const key of serviceMapDisplayKeys) {
    const value = display[key];
    if (value !== undefined) params.set(key, value);
  }
  return readMapDisplay(params);
}
