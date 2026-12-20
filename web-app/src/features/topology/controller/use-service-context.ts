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

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useDeferredValue, useState } from 'react';
import { servicePerformanceQueryKey } from '@/shared/service-catalog/service-profile';
import { ApiMessageError } from '@/core/http/api-message';
import {
  loadObjectiveMonitors,
  loadServiceContext,
  loadStatusComponents,
  saveMapSettings
} from '../api/service-context';
import { classifyTopologyError } from '../api/topology-api';
import { serviceTrendParams } from '../api/service-call-trend';
import type { ServiceTrendScope } from '../model/service-trend';
import type { MapSettings } from '../model/service-context';
import { useCallViewer } from './use-call-viewer';
import { topologyQueryKeys } from './topology-query-keys';

export function useServiceContext({ window, source }: ServiceTrendScope) {
  const scope = serviceTrendParams(window, source).toString();
  const viewer = useCallViewer();
  const key = topologyQueryKeys.context(scope, viewer);
  const data = useQuery({ queryKey: key, queryFn: ({ signal }) => loadServiceContext(scope, signal), retry: false });
  return { data: data.data, failure: data.error ? classifyTopologyError(data.error).kind : undefined };
}

export function useServiceSettings({ window, source }: ServiceTrendScope) {
  const client = useQueryClient();
  const scope = serviceTrendParams(window, source).toString();
  const viewer = useCallViewer();
  const key = topologyQueryKeys.context(scope, viewer);
  const components = useQuery({
    queryKey: topologyQueryKeys.components(viewer),
    queryFn: ({ signal }) => loadStatusComponents(signal)
  });
  const monitorChoices = useObjectiveMonitors(scope);
  const save = useMutation({
    mutationFn: (settings: MapSettings) => saveMapSettings(scope, settings),
    onSuccess: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: topologyQueryKeys.all }),
        client.invalidateQueries({ queryKey: servicePerformanceQueryKey })
      ]),
    onError: error => {
      if (error instanceof ApiMessageError && error.status === 409) void client.invalidateQueries({ queryKey: key });
    }
  });
  return {
    monitorChoices,
    components,
    save,
    conflict: save.error instanceof ApiMessageError && save.error.status === 409
  };
}

function useObjectiveMonitors(scope: string) {
  const viewer = useCallViewer();
  const [search, setSearch] = useState('');
  const deferred = useDeferredValue(search.trim().slice(0, 128));
  const query = useQuery({
    queryKey: topologyQueryKeys.objectiveMonitors(scope, deferred, viewer),
    queryFn: ({ signal }) => loadObjectiveMonitors(scope, deferred, signal),
    retry: false
  });
  return { options: query.data ?? [], failed: query.isError, loading: query.isFetching, search: setSearch };
}
