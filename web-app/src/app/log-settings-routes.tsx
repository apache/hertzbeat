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

import type { RouteObject } from 'react-router-dom';
import { loadLogArchivesRoute } from '@/features/settings/log-archives';
import { loadLogPipelinesRoute } from '@/features/settings/log-pipelines';
import { ResourceRouteAccess } from './resource-route-access';
import { getAppRouteIdentity } from './route-registry';

const loaders = { 'log-archives': loadLogArchivesRoute, 'log-pipelines': loadLogPipelinesRoute };

export function logSettingsRoute(id: keyof typeof loaders): RouteObject {
  return {
    ...getAppRouteIdentity(id),
    element: <ResourceRouteAccess routeId={id} />,
    children: [{ index: true, lazy: loaders[id] }]
  };
}
