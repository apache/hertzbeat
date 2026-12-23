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

import type { TFunction } from 'i18next';
import type { ExploreQuery } from './explore-query';
import type { ExploreSubmissionDraft } from './explore-submission-types';
import { sharedSubmissionPatch } from './explore-submission-shared';
import type { MetricConsole } from './explore-signal-contract';

export function metricCatalogScope<T extends ExploreQuery>(query: T, draft: ExploreSubmissionDraft): T {
  if (query.signal !== 'metrics' || draft.signal !== 'metrics') return query;
  const { serviceName, serviceNamespace, environment, instance, endpoint } = sharedSubmissionPatch(draft);
  return { ...query, serviceName, serviceNamespace, environment, instance, endpoint };
}

export const METRIC_INVENTORY_LIMIT = 100;
export const METRIC_SEARCH_MAX_LENGTH = 128;
type MetricDeclaredMetadata = {
  state: 'available' | 'unavailable';
  source: string | null;
  quality: string | null;
  originalName: string | null;
  declaredType: string | null;
  declaredUnit: string | null;
  temporality: string | null;
  description: string | null;
  sampleRole: 'unknown';
  sampleUnit: null;
};
// A rejected selection leaves the full inventory open, with the current draft intact.
export type MetricCatalogSelection = (name: string, metadata?: MetricDeclaredMetadata) => false | void;

export function catalogMetricPatch(
  metric: string,
  row: { metric: string; autoWeight?: boolean | undefined },
  metadata?: MetricDeclaredMetadata
) {
  if (
    row.autoWeight !== false &&
    metadata?.state === 'available' &&
    metadata.source === 'opentelemetry' &&
    metadata.quality === 'declared'
  ) {
    if (['counter', 'updowncounter', 'updown_counter', 'histogram', 'summary'].includes(metadata.declaredType ?? ''))
      return { metric, autoWeight: undefined };
    if (metadata.declaredType === 'gauge' && row.metric !== metric) return { metric, autoWeight: true };
  }
  return { metric };
}

export type MetricLabels = {
  context: MetricConsole['context'];
  source: 'greptime-labels';
  state: 'ready' | 'unavailable' | 'scope_too_large';
  limit: number;
  truncated: boolean;
  items: string[];
};
export const queryActivityOptions = ['all', '30', '60', '90'] as const;
export type QueryActivity = (typeof queryActivityOptions)[number];

export const inventoryTypes = {
  submissionType: ['gauge', 'count', 'rate', 'distribution', 'histogram', 'sum', 'summary', 'mixed', 'unknown'],
  basis: ['reported', 'instrument', 'partial', 'unknown'],
  temporality: ['instant', 'delta', 'cumulative', 'mixed', 'partial', 'unknown'],
  queryValueType: ['number', 'histogram', 'mixed', 'unknown']
} as const;
type InventoryTypeInfo = { [K in keyof typeof inventoryTypes]: (typeof inventoryTypes)[K][number] };

export type MetricInventory = {
  activityState?: 'ready' | 'no_history' | 'unavailable' | null | undefined;
  activitySince?: number | null | undefined;
  context:
    | (NonNullable<MetricConsole['context']> & {
        collectorId?: string | null | undefined;
        instance?: string | null | undefined;
        endpoint?: string | null | undefined;
      })
    | null;
  source: 'greptime-inventory';
  limit: number;
  truncated: boolean;
  items: Array<{
    metricName: string;
    family: string | null;
    lastSampleAt?: number | null | undefined;
    activity?: { lastReceivedAt: number | null; lastQueriedAt: number | null } | null | undefined;
    metadata?: MetricDeclaredMetadata;
    originalNameAmbiguous?: boolean | undefined;
    typeInfo?: InventoryTypeInfo | null | undefined;
  }>;
};
export type MetricInventoryViewModel = {
  activity?: QueryActivity | undefined;
  search: string;
  setSearch: (search: string) => void;
  state: 'loading' | 'error' | 'permission' | 'ready';
  data: MetricInventory | undefined;
  retry: () => void;
};

export type MetricLabelSuggestions = {
  state: 'idle' | 'loading' | 'ready' | 'unavailable' | 'error' | 'permission';
  items: string[];
  truncated: boolean;
};

export function catalogCountMessage(model: MetricInventoryViewModel, t: TFunction) {
  const count = model.data?.items.length ?? 0;
  if (model.activity && model.activity !== 'all' && !count) return t('explore.metricInventory.noActivityMatches');
  if (model.search && !count) return t('explore.novice.catalogNoMatch');
  if (model.data?.truncated) return t('exploreMetric.catalogTruncated', { count });
  return t(count ? 'exploreMetric.catalogCount' : 'exploreMetric.catalogEmpty', { count });
}
