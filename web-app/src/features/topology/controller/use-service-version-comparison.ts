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

import { useQuery } from '@tanstack/react-query';
import { useLocation, useNavigate } from 'react-router-dom';
import { z } from 'zod';
import { loadServiceVersionComparison } from '../api/service-version-comparison-api';
import { serviceTrendParams } from '../api/service-call-trend';
import { classifyTopologyError } from '../api/topology-api';
import type { ServiceTrendScope } from '../model/service-trend';
import type { VersionPair } from '../model/service-version-comparison';
import { useCallViewer } from './use-call-viewer';
import { topologyQueryKeys } from './topology-query-keys';

const storedPosition = z.object({ scope: z.string(), baseline: z.string(), comparison: z.string() });
const locationState = z.record(z.string(), z.unknown()).catch({});

export function useServiceVersionComparison(scope: ServiceTrendScope, versions: string[]) {
  const location = useLocation();
  const viewer = useCallViewer();
  const navigate = useNavigate();
  const context = serviceTrendParams(scope.window, scope.source).toString();
  const identity = JSON.stringify([viewer[0], viewer[1], context]);
  const state = locationState.parse(location.state as unknown);
  const stored = storedPosition.safeParse(state.serviceVersionComparison);
  const pair =
    stored.success && stored.data.scope === identity && validPair(stored.data, versions)
      ? { baseline: stored.data.baseline, comparison: stored.data.comparison }
      : undefined;
  const result = useQuery({
    queryKey: topologyQueryKeys.versionComparison(context, viewer, pair),
    queryFn: ({ signal }) => loadServiceVersionComparison(context, pair!, signal),
    enabled: pair !== undefined,
    retry: false
  });
  function change(next?: VersionPair) {
    if (next && !validPair(next, versions)) return;
    void navigate(
      { pathname: location.pathname, search: location.search },
      {
        replace: true,
        preventScrollReset: true,
        state: { ...state, serviceVersionComparison: next && { ...next, scope: identity } }
      }
    );
  }
  const { data, error } = result;
  return {
    data,
    pair,
    open: () => change({ baseline: versions[1]!, comparison: versions[0]! }),
    close: () => change(),
    change,
    retry: () => void result.refetch(),
    failure: error ? classifyTopologyError(error).kind : undefined
  };
}

function validPair(pair: VersionPair, versions: string[]) {
  return pair.baseline !== pair.comparison && versions.includes(pair.baseline) && versions.includes(pair.comparison);
}
