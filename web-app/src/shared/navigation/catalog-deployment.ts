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

import { normalizeInvestigationTimeZone, parseQueryContext } from '@/shared/query-context';
import { buildEntityDetailPath } from './app-paths';

export type CatalogDeployment = {
  serviceName: string;
  serviceNamespace?: string | null | undefined;
  environment?: string | null | undefined;
  start: number;
  end: number;
  timeZone: string;
};

export function buildObservedRecordPath(id: number, deployment: CatalogDeployment, returnTo?: string) {
  const record = new URL(buildEntityDetailPath(id, returnTo), 'https://hertzbeat.local');
  const params = record.searchParams;
  params.set('deployment', 'observed');
  for (const [key, value] of Object.entries(deployment)) {
    if (
      ['serviceName', 'serviceNamespace', 'environment', 'start', 'end', 'timeZone'].includes(key) &&
      value != null &&
      value !== ''
    )
      params.set(key, String(value));
  }
  return `${record.pathname}?${params}`;
}

export function readCatalogDeployment(params: URLSearchParams): CatalogDeployment | undefined {
  if (params.get('deployment') !== 'observed') return;
  const { serviceName, serviceNamespace, environment } = parseQueryContext(params);
  const start = Number(params.get('start'));
  const end = Number(params.get('end'));
  const timeZone = normalizeInvestigationTimeZone(params.get('timeZone') ?? undefined);
  if (
    !serviceName ||
    !timeZone ||
    !Number.isSafeInteger(start) ||
    start <= 0 ||
    !Number.isSafeInteger(end) ||
    end <= start
  )
    return;
  return { serviceName, serviceNamespace, environment, start, end, timeZone };
}
