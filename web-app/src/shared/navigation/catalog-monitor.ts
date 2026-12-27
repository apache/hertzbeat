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

import { parseQueryContext, writeQueryContext } from '@/shared/query-context';
import { buildEntityDetailPath, monitorRoutePaths } from './app-paths';
import { readCatalogDeployment, type CatalogDeployment } from './catalog-deployment';

type ServiceIdentity = Pick<CatalogDeployment, 'serviceName' | 'serviceNamespace' | 'environment'>;
export type CatalogMonitorContext = {
  entityId: number;
  returnTo: string;
  deployment: CatalogDeployment | undefined;
  identity: ServiceIdentity | undefined;
};

export function buildCatalogMonitorCreatePath(context: CatalogMonitorContext) {
  if (!context.identity) return;
  const params = new URLSearchParams({ from: 'catalog', returnTo: context.returnTo });
  if (context.deployment) return `${monitorRoutePaths.create}?${params}`;
  const { serviceName, serviceNamespace, environment } = context.identity;
  return `${monitorRoutePaths.create}?${writeQueryContext(params, { serviceName, serviceNamespace: serviceNamespace ?? undefined, environment: environment ?? undefined })}`;
}

export function readCatalogMonitorContext(params: URLSearchParams) {
  const returnTo = params.get('returnTo');
  if (params.get('from') !== 'catalog' || !returnTo) return;
  const { serviceName, serviceNamespace, environment } = parseQueryContext(params);
  const registered =
    serviceName && singleServiceIdentity(params) ? { serviceName, serviceNamespace, environment } : undefined;
  return catalogMonitorOrigin(returnTo, registered);
}

export function catalogMonitorOrigin(
  returnTo: string,
  registered?: ServiceIdentity
): CatalogMonitorContext | undefined {
  const [pathname] = returnTo.split(/[?#]/, 1);
  const entityId = Number(pathname?.split('/').at(-1));
  if (!Number.isSafeInteger(entityId) || entityId <= 0 || pathname !== buildEntityDetailPath(entityId)) return;
  const record = new URL(returnTo, 'https://hertzbeat.local').searchParams;
  const deployment = singleServiceIdentity(record) ? readCatalogDeployment(record) : undefined;
  return { entityId, returnTo, deployment, identity: record.has('deployment') ? deployment : registered };
}

export function catalogMonitorLabels(identity: ServiceIdentity | undefined) {
  if (!identity) return;
  return {
    'service.name': identity.serviceName,
    ...(identity.serviceNamespace && { 'service.namespace': identity.serviceNamespace }),
    ...(identity.environment && { 'deployment.environment.name': identity.environment })
  };
}

function singleServiceIdentity(params: URLSearchParams) {
  return ['serviceName', 'serviceNamespace', 'environment'].every(key => params.getAll(key).length <= 1);
}
