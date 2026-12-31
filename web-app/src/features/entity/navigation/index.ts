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

import { buildEntityDetailPath } from '@/shared/navigation/app-paths';
import { catalogMonitorOrigin } from '@/shared/navigation/catalog-monitor';
import { readEntityMonitorQuery, writeEntityMonitorQuery } from '../model/entity-monitor-query';
import { safeEntityReturnTo } from '../model/entity-view-model';

export { safeEntityListPath } from '../model/entity-query';

const bindingScopeKeys = new Set([
  'start',
  'end',
  'timeZone',
  'source',
  'traceId',
  'spanId',
  'deployment',
  'serviceName',
  'serviceNamespace',
  'environment'
]);

export function entityMonitorReturnTo(value: string) {
  if (!value.endsWith('#entity-monitors')) return;
  const origin = catalogMonitorOrigin(value);
  if (!origin) return;
  const url = new URL(value, 'https://hertzbeat.local');
  if (url.hash !== '#entity-monitors') return;
  const params = new URLSearchParams();
  for (const [key, entry] of url.searchParams) {
    if (bindingScopeKeys.has(key)) params.append(key, entry);
  }
  const parent = url.searchParams.get('returnTo');
  if (parent?.startsWith('/') && !parent.startsWith('//') && !parent.includes('\\')) {
    params.set('returnTo', safeEntityReturnTo(parent));
  }
  const search = writeEntityMonitorQuery(params.toString(), readEntityMonitorQuery(url.searchParams));
  return buildEntityDetailPath(origin.entityId) + (search ? '?' + search : '') + url.hash;
}
