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

const fields = { journey: 'frontendJourney', operation: 'frontendOperation', view: 'frontendView' } as const;

export type ServiceFrontendActivity = {
  journey?: string | undefined;
  operation?: string | undefined;
  view?: string | undefined;
};

export function isFrontendActivityLabel(field: keyof ServiceFrontendActivity, value: string) {
  if (value.trim() !== value || [...value].length > 128 || !/^[\p{L}\p{M}\p{N}\p{P}\p{S}\p{Zs}]+$/u.test(value))
    return false;
  return field === 'view'
    ? value.startsWith('/') && !/\/\/|[?#\\]/u.test(value)
    : !value.includes('://') && !value.startsWith('//');
}

export function readFrontendActivity(params: URLSearchParams): ServiceFrontendActivity | undefined {
  if (params.get('frontendActivity') !== 'true') return;
  const activity: ServiceFrontendActivity = {};
  for (const key of Object.keys(fields) as Array<keyof typeof fields>) {
    const value = params.get(fields[key]);
    if (value === null) continue;
    if (!isFrontendActivityLabel(key, value)) return;
    activity[key] = value;
  }
  return activity;
}

export function writeFrontendActivity(params: URLSearchParams, activity: ServiceFrontendActivity) {
  params.set('frontendActivity', 'true');
  for (const key of Object.keys(fields) as Array<keyof typeof fields>) {
    const value = activity[key];
    if (value) params.set(fields[key], value);
  }
}
