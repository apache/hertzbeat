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

import { QUERY_CONTEXT_FIELDS } from '@/shared/query-context';
import type { ExploreQueryPatch } from './explore-query-patch';
import type { ExploreDraftField, ExploreSubmissionDraft } from './explore-submission-model';
import { TRACE_OPERATION_EMPTY } from './explore-trace-operation';

const sharedDraftFields: Partial<Record<keyof ExploreQueryPatch, ExploreDraftField>> = {
  serviceName: 'serviceName',
  serviceNamespace: 'serviceNamespace',
  environment: 'environment',
  [QUERY_CONTEXT_FIELDS.instance]: QUERY_CONTEXT_FIELDS.instance,
  [QUERY_CONTEXT_FIELDS.endpoint]: QUERY_CONTEXT_FIELDS.endpoint,
  query: 'query'
};

const signalDraftFields: Record<
  ExploreSubmissionDraft['signal'],
  Partial<Record<keyof ExploreQueryPatch, ExploreDraftField>>
> = {
  metrics: {
    metricFilter: 'metricFilter',
    groupBy: 'groupBy',
    aggregation: 'aggregation',
    temporalAggregation: 'temporalAggregation',
    step: 'stepSeconds'
  },
  logs: {
    sort: 'sort',
    logSort: 'logSort',
    logAnalysis: 'logAnalysis',
    logCalculatedV2: 'logCalculatedV2',
    searchSyntax: 'searchSyntax',
    logGroupSelection: 'logGroupSelection',
    logNumericRange: 'logNumericRange',
    severityText: 'severityText',
    severityCategory: 'severityCategory',
    traceId: 'traceId',
    spanId: 'spanId',
    resourceFilter: 'resourceFilter',
    attributeFilter: 'attributeFilter',
    hideInternal: 'hideInternal',
    hideNoise: 'hideNoise'
  },
  traces: {
    traceStructure: 'traceStructure',
    traceOperation: 'traceOperation',
    traceSearchId: 'traceId',
    spanId: 'spanId',
    attributeFilter: 'attributeFilter',
    sort: 'sort',
    traceId: 'traceId',
    resourceFilter: 'resourceFilter',
    minDurationMs: 'minDurationMs',
    maxDurationMs: 'maxDurationMs',
    errorOnly: 'errorOnly',
    spanScope: 'spanScope',
    hideInternal: 'hideInternal'
  }
};

export function draftFieldForQueryKey(draft: ExploreSubmissionDraft, key: keyof ExploreQueryPatch) {
  return sharedDraftFields[key] ?? signalDraftFields[draft.signal][key];
}

function isBooleanDraftField(field: ExploreDraftField) {
  return field === 'errorOnly' || field === 'hideInternal' || field === 'hideNoise';
}

export function clearedDraftField(field: ExploreDraftField) {
  if (field === 'traceOperation') return TRACE_OPERATION_EMPTY;
  if (field === 'logGroupSelection' || field === 'logSort' || field === 'logNumericRange') return undefined;
  return isBooleanDraftField(field) ? false : '';
}
