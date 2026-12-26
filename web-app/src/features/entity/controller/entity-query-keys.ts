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

import type { CatalogMonitorContext } from '@/shared/navigation/catalog-monitor';
import type { RegistrationScope } from '../model/entity-registration-model';
import { entityRegistrationQueryKeys } from '../model/entity-registration-query';
import type { EntityMonitorQuery } from '../model/entity-contract';
import { normalizeEntityMonitorQuery } from '../model/entity-monitor-query';

export const entityQueryKeys = {
  dependencyDecisions: (operator: string, scope: import('../model/service-dependency').DependencyScope) =>
    ['entities', 'dependency-decisions', operator, scope] as const,
  registration: entityRegistrationQueryKeys.preview,
  registrationApply: entityRegistrationQueryKeys.apply,
  all: ['entities'] as const,
  lists: () => [...entityQueryKeys.all, 'list'] as const,
  observations: (operator: string, scope: RegistrationScope | undefined, pageIndex: number) =>
    [...entityQueryKeys.lists(), 'observations', operator, scope, pageIndex] as const,
  list: (scope: string) => [...entityQueryKeys.all, 'list', scope] as const,
  details: () => [...entityQueryKeys.all, 'detail'] as const,
  detail: (id: number | undefined) => [...entityQueryKeys.all, 'detail', id] as const,
  signal: (id: number, signal: string, window: string, refreshRevision: number, source = 'external') =>
    [...entityQueryKeys.detail(id), 'signal', signal, window, refreshRevision, source] as const,
  monitorPages: (id: number | undefined) => [...entityQueryKeys.detail(id), 'monitors'] as const,
  monitorCreation: (workspace: string | null | undefined, context: CatalogMonitorContext | undefined) =>
    [
      ...entityQueryKeys.detail(context?.entityId),
      'monitor-create',
      workspace,
      context?.deployment ?? context?.identity
    ] as const,
  monitors: (id: number | undefined, query: EntityMonitorQuery) =>
    [...entityQueryKeys.monitorPages(id), normalizeEntityMonitorQuery(query)] as const,
  editor: (id: number | undefined) => [...entityQueryKeys.all, 'editor', id] as const,
  definitions: () => [...entityQueryKeys.all, 'definition'] as const,
  definition: (id: number | undefined, format: string) => [...entityQueryKeys.definitions(), id, format] as const,
  discovery: (scope: string) => [...entityQueryKeys.all, 'discovery', scope] as const,
  suggestions: () => [...entityQueryKeys.all, 'suggestions'] as const
};
