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

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { loadProfileGraph, loadProfileInventory, loadRetainedProfileSeries } from '../api/service-profiling';
import type { ServiceProfilingView } from '../model/service-profiling';
import { serviceRead } from '../model/services-model';
import { servicesQueryKeys } from './services-query-keys';

export function useServiceProfiling(scope: string | undefined, workspaceId: string): ServiceProfilingView {
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<string>();
  const inventory = useQuery({
    queryKey: servicesQueryKeys.profileInventory(scope, workspaceId),
    enabled: scope !== undefined,
    queryFn: ({ signal }) => loadProfileInventory(scope ?? '', signal),
    retry: false
  });
  const types = inventory.data?.types ?? [];
  const selected =
    types.find(type => type.id === choice) ??
    types.find(type => type.sample === 'cpu' && type.unit === 'nanoseconds') ??
    types[0];
  const loadGraph = Boolean(scope && selected && open);
  const loadRetainedSeries = loadGraph && Boolean(selected?.sample.startsWith('inuse_'));
  const graph = useServiceProfileGraph(scope, workspaceId, loadGraph ? selected?.id : undefined);
  const retainedSeries = useQuery({
    queryKey: servicesQueryKeys.retainedProfileSeries(scope, workspaceId, selected?.id),
    enabled: loadRetainedSeries,
    queryFn: ({ signal }) => loadRetainedProfileSeries(scope ?? '', selected?.id ?? '', signal),
    retry: false
  });
  return {
    open,
    setOpen,
    setChoice,
    selected,
    inventory: serviceRead(inventory, scope !== undefined),
    graph,
    retainedSeries: serviceRead(retainedSeries, loadRetainedSeries),
    types
  };
}

export function useServiceProfileGraph(scope: string | undefined, workspaceId: string, type: string | undefined) {
  const enabled = Boolean(scope && type);
  const read = useQuery({
    queryKey: servicesQueryKeys.profileStacks(scope, workspaceId, type),
    enabled,
    queryFn: ({ signal }) => loadProfileGraph(scope ?? '', type ?? '', signal),
    retry: false
  });
  return serviceRead(read, enabled);
}
