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

import { applicationRoutePaths, buildEntityDetailPath, entityRoutePaths } from './app-paths';

import { buildObservedRecordPath, readCatalogDeployment, type CatalogDeployment } from './catalog-deployment';

type CatalogService = { name: string; namespace?: string | null | undefined; environment?: string | null | undefined };

export function buildCatalogIntakePath(service?: CatalogService, entityId?: number, deployment?: CatalogDeployment) {
  const params = new URLSearchParams({ from: 'catalog' });
  if (service?.name) params.set('serviceName', service.name);
  if (service?.namespace) params.set('serviceNamespace', service.namespace);
  if (service?.environment) params.set('environment', service.environment);
  if (entityId && Number.isSafeInteger(entityId) && entityId > 0) params.set('catalogEntity', String(entityId));
  if (deployment) {
    params.set('deployment', 'observed');
    params.set('start', String(deployment.start));
    params.set('end', String(deployment.end));
    params.set('timeZone', deployment.timeZone);
  }
  return `${applicationRoutePaths.instrumentation}?${params}`;
}

export function readCatalogIntake(params: URLSearchParams) {
  if (params.get('from') !== 'catalog') return { service: undefined, returnPath: undefined };
  const id = params.get('catalogEntity') ?? '';
  const dimension = (key: string) => {
    const value = params.get(key)?.trim() ?? '';
    return value.length <= 128 && Array.from(value).every(char => char.charCodeAt(0) >= 32) ? value : '';
  };
  const name = dimension('serviceName');
  const deployment = readCatalogDeployment(params);
  return {
    service: name
      ? { name, namespace: dimension('serviceNamespace'), environment: dimension('environment') }
      : undefined,
    returnPath:
      /^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id))
        ? deployment
          ? buildObservedRecordPath(Number(id), deployment)
          : buildEntityDetailPath(Number(id))
        : entityRoutePaths.list
  };
}
