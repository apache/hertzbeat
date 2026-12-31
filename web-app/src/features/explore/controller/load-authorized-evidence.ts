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

import type { QueryFunctionContext } from '@tanstack/react-query';
import { classifyExploreSignalError } from '../api/explore-signal-api-model';
import type { ExploreQuery } from '../model/explore-model';
import { exploreQueryKeys } from './explore-query-keys';

export async function loadAuthorizedEvidence<T>(
  { client, signal, queryKey }: QueryFunctionContext,
  load: (signal: AbortSignal) => Promise<T>,
  historySignal?: ExploreQuery['signal']
) {
  try {
    return await load(signal);
  } catch (error) {
    if (signal.aborted || !(error instanceof Error) || classifyExploreSignalError(error) !== 'permission') throw error;
    // A denied history request invalidates all its pages and refresh generations. A facet denial is local.
    const cache = client.getQueryCache();
    const current = cache.find({ queryKey });
    const affected = historySignal
      ? cache.findAll({
          queryKey: exploreQueryKeys.historyRoot,
          predicate: query => query.queryKey[2] === historySignal
        })
      : cache.findAll({ queryKey, exact: true });
    if (historySignal === 'traces') affected.push(...cache.findAll({ queryKey: exploreQueryKeys.traceAnalyticsRoot }));
    for (const query of affected) {
      // Keep observers attached. A response started before the denial must not repopulate their cache.
      if (query !== current && query.state.fetchStatus !== 'idle') void query.cancel({ silent: true });
      // The history request owns its denial. Clear dependent panels immediately
      // without announcing the same error in each one before they unmount.
      const dependent = historySignal === 'traces' && query.queryKey[0] === exploreQueryKeys.traceAnalyticsRoot[0];
      query.setState({
        data: undefined,
        dataUpdatedAt: 0,
        ...(dependent ? { status: 'pending', error: null } : { status: 'error', error }),
        fetchStatus: 'idle'
      });
    }
    throw error;
  }
}
