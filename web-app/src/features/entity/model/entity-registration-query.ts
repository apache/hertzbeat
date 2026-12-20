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

const root = ['entities'] as const;
type RegistrationQueryScope = {
  start: number;
  end: number;
  environment?: string | undefined;
  serviceNamespace?: string | undefined;
  serviceName?: string | undefined;
  search?: string | undefined;
  serviceSelection?: 'logical' | 'deployment' | undefined;
};

export const entityRegistrationQueryKeys = {
  lists: () => [...root, 'list'] as const,
  preview: (workspaceId: string, scope: RegistrationQueryScope) =>
    [
      ...root,
      'registration',
      workspaceId,
      {
        start: scope.start,
        end: scope.end,
        environment: scope.environment?.trim() || null,
        serviceNamespace: scope.serviceNamespace?.trim() || null,
        serviceName: scope.serviceName?.trim() || null,
        search: scope.search?.trim() || null,
        serviceSelection: scope.serviceSelection ?? null
      }
    ] as const,
  apply: (workspaceId: string, scope: RegistrationQueryScope) =>
    [...entityRegistrationQueryKeys.preview(workspaceId, scope), 'apply'] as const
};
