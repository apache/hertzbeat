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

import { apiMessageGet, apiMessagePut } from '@/core/http/api-message';
import {
  componentOptions,
  mapSettings,
  monitorLinks,
  serviceContext,
  type MapSettings
} from '../model/service-context';

const endpoint = '/api/entities/services/observations/context?';
export async function loadServiceContext(scope: string, signal: AbortSignal) {
  return serviceContext.parse(await apiMessageGet(endpoint + scope, { signal }));
}
export async function saveMapSettings(scope: string, settings: MapSettings) {
  return mapSettings.parse(await apiMessagePut(endpoint + scope, settings));
}
export async function loadStatusComponents(signal: AbortSignal) {
  return componentOptions
    .parse(await apiMessageGet('/api/status/page/public/component?days=1', { signal }))
    .map(({ info }) => ({ value: info.id, label: info.name }));
}

export async function loadObjectiveMonitors(scope: string, search: string, signal: AbortSignal) {
  const params = new URLSearchParams(scope);
  if (search) params.set('search', search);
  return monitorLinks
    .parse(await apiMessageGet('/api/entities/services/observations/context/monitors?' + params.toString(), { signal }))
    .map(({ id, name }) => ({ value: id, label: name }));
}
