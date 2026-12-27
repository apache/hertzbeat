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

import { useCallback, useEffect } from 'react';
import type { useSearchParams } from 'react-router-dom';
import {
  parseTopologyQuery,
  parseTopologySelection,
  writeTopologyQuery,
  writeTopologySelection
} from '../model/topology-model';
import type { TopologyInteraction } from '../model/topology-view-model';

function resolveTopologySelection(params: URLSearchParams) {
  try {
    return { valid: true, selection: parseTopologySelection(params) };
  } catch {
    return { valid: false, selection: { kind: 'none' as const } };
  }
}

export function useRouteSelection(params: URLSearchParams, setParams: ReturnType<typeof useSearchParams>[1]) {
  const routeSelection = resolveTopologySelection(params);
  const updateSelection = useCallback(
    (selection: TopologyInteraction['selected'], origin: 'gesture' | 'reconcile') => {
      try {
        const queryParams = writeTopologyQuery(parseTopologyQuery(params));
        const next = writeTopologySelection(queryParams, selection);
        // Keep the rendered controls and the router on the same history entry. A deferred
        // replacement can otherwise discard the next click as belonging to an old page.
        const replace = () => setParams(next, { replace: true, flushSync: true });
        if (origin === 'gesture') replace();
        else queueMicrotask(replace); // Finish the effect before requesting a synchronous render.
      } catch {
        // Invalid query evidence stays visible; selection cannot repair its request scope.
      }
    },
    [params, setParams]
  );
  useEffect(() => {
    if (routeSelection.valid) return;
    updateSelection({ kind: 'none' }, 'reconcile');
  }, [routeSelection.valid, updateSelection]);

  return { routeSelection, updateSelection };
}
