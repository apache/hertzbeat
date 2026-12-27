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

import { validTraceOperationScope } from './explore-trace-operation';
import { traceLookupError } from './explore-field-contract';
import type { ExploreQuery } from './explore-query';

export function invalidExploreContextMessageKey(query: ExploreQuery) {
  if (query.signal === 'traces') {
    if (!validTraceOperationScope(query)) return 'exploreTrace.operation.invalid';
    const error = traceLookupError(query.traceId, query.spanId);
    if (error)
      return error.field === 'traceId'
        ? 'exploreInvestigation.trace.invalidTraceId'
        : 'exploreInvestigation.trace.invalidSpanId';
  }
  if (query.source !== undefined && !['external', 'self'].includes(query.source)) return 'exploreSource.invalid';
  if (query.source === 'self' && 'hideInternal' in query && query.hideInternal) return 'exploreSource.hideConflict';
  return query.signal === 'logs' && query.logReferenceJoin !== undefined
    ? 'explore.retiredReferenceJoin'
    : 'explore.handoffInvalid';
}
