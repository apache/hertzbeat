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

import { useState } from 'react';
import { serviceMapFacetKeys } from '@/shared/navigation/service-map-panel';
import type { TopologyQuery } from '../model/topology-model';

export function useMapPaths(query: TopologyQuery, initiallyExpanded = false) {
  const key = JSON.stringify([
    query.environment,
    query.window,
    query.search,
    ...serviceMapFacetKeys.map(field => query[field])
  ]);
  const [choice, setChoice] = useState<{ key: string; expanded: boolean }>();
  const expanded = choice?.key === key ? choice.expanded : initiallyExpanded;
  return { expanded, toggle: () => setChoice({ key, expanded: !expanded }) };
}
