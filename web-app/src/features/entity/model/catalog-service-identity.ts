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

import type { CatalogDeployment } from '@/shared/navigation/catalog-deployment';
import type { EntityRecord, EntityIdentity } from './entity-contract';
import type { EditableEntityInfo, EditableIdentity, LinkedServiceIdentity } from './entity-editor-contract';

type IdentityRow = Pick<EditableIdentity, 'identityKey' | 'identityValue' | 'identityType' | 'primaryIdentity'>;

function preferredIdentity(identities: IdentityRow[], key: string) {
  const matching = identities.filter(item => item.identityKey === key && item.identityValue?.trim());
  return matching.find(item => item.primaryIdentity) ?? matching[0];
}

export function linkedServiceIdentity(
  entity: Pick<EditableEntityInfo, 'type' | 'source'> | undefined,
  identities: IdentityRow[]
): LinkedServiceIdentity | undefined {
  if (!entity) return;
  const observed = entity.source === 'otel_resource';
  if (!observed && entity.type !== 'service') return;
  const rows = observed ? identities.filter(row => row.identityType !== 'derived') : identities;
  const name = preferredIdentity(rows, 'service.name');
  if (!observed && (!name || name.identityType === 'derived')) return;
  return {
    name: name?.identityValue ?? undefined,
    namespace: preferredIdentity(rows, 'service.namespace')?.identityValue ?? undefined
  };
}

export function catalogServiceIdentity(
  entity: EntityRecord | undefined,
  identities: EntityIdentity[],
  deployment?: CatalogDeployment
) {
  if (entity?.type !== 'service') return;
  if (deployment)
    return {
      name: deployment.serviceName,
      namespace: deployment.serviceNamespace,
      environment: deployment.environment
    };
  const linked = linkedServiceIdentity(entity, identities);
  const value = (key: string) => preferredIdentity(identities, key)?.identityValue;
  const environment = value('deployment.environment.name') ?? entity.environment;
  if (linked) return linked.name ? { name: linked.name, namespace: linked.namespace, environment } : undefined;
  return {
    name: value('service.name') ?? entity.name,
    namespace: value('service.namespace') ?? entity.namespace,
    environment
  };
}

export function registeredMonitorService(entity: EntityRecord, identities: EntityIdentity[]) {
  const rows =
    entity.source === 'otel_resource' ? identities.filter(row => row.identityType !== 'derived') : identities;
  const values = (key: string) => [
    ...new Set(rows.filter(row => row.identityKey === key && row.identityValue.trim()).map(row => row.identityValue))
  ];
  const names = values('service.name');
  const namespaces = values('service.namespace');
  const environments = values('deployment.environment.name');
  const [serviceName] = names;
  if (!serviceName || names.length > 1 || namespaces.length > 1 || environments.length > 1) return;
  return { serviceName, serviceNamespace: namespaces[0], environment: environments[0] };
}
