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

import { metricReferenceContext } from '@/shared/query-context/metric-reference-join';
import { z } from 'zod';
import { metricTelemetryContext } from '@/shared/query-context/metric-telemetry-source';

import { ExploreSignalContractError, type MetricConsole } from '../model/explore-signal-contract';
import { inventoryTypes, type MetricInventory } from '../model/explore-metric-inventory';
import {
  jsonValueSchema,
  nullableIntegerSchema,
  nullableNonNegativeIntegerSchema,
  nullableStringMapSchema,
  nullableStringSchema,
  nonNegativeIntegerSchema
} from './explore-wire-schema';

export const metricContextSchema = z.object({
  ...metricTelemetryContext,
  ...metricReferenceContext,
  entityId: nullableNonNegativeIntegerSchema,
  entityType: nullableStringSchema,
  entityName: nullableStringSchema,
  serviceName: nullableStringSchema,
  serviceNamespace: nullableStringSchema,
  environment: nullableStringSchema,
  operationName: nullableStringSchema,
  start: nullableNonNegativeIntegerSchema,
  end: nullableNonNegativeIntegerSchema
});

const metricFieldSchema = z.object({
  name: nullableStringSchema,
  type: z.enum(['number', 'string', 'time', 'bool', 'histogram']).nullable(),
  unit: nullableStringSchema
});

export const metricFrameSchema = z.object({
  schema: z
    .object({
      fields: z.array(metricFieldSchema).nullable(),
      labels: nullableStringMapSchema,
      meta: nullableStringMapSchema
    })
    .nullable(),
  data: z.array(z.array(jsonValueSchema)).nullable()
});

const metricResultsSchema = z.object({
  refId: nullableStringSchema,
  status: nullableIntegerSchema,
  msg: nullableStringSchema,
  frames: z.array(metricFrameSchema).nullable()
});

const metricStatsSchema = z
  .object({
    totalSeries: nonNegativeIntegerSchema,
    nonEmptySeries: nonNegativeIntegerSchema,
    latestObservedAt: nullableNonNegativeIntegerSchema
  })
  .refine(stats => stats.nonEmptySeries <= stats.totalSeries);

const metricConsoleSchema: z.ZodType<MetricConsole> = z.object({
  context: metricContextSchema.nullable(),
  query: nullableStringSchema,
  datasource: nullableStringSchema,
  queryMode: nullableStringSchema,
  results: metricResultsSchema.nullable(),
  stats: metricStatsSchema.nullable(),
  emptyStateReason: nullableStringSchema,
  errorMessage: nullableStringSchema
});

export function parseMetricConsole(value: unknown): MetricConsole {
  const result = metricConsoleSchema.safeParse(value);
  if (!result.success) throw new ExploreSignalContractError();
  return result.data;
}

const unavailableMetadata = {
  state: 'unavailable' as const,
  source: null,
  quality: null,
  originalName: null,
  declaredType: null,
  declaredUnit: null,
  temporality: null,
  description: null,
  sampleRole: 'unknown' as const,
  sampleUnit: null
};
const metricMetadataSchema = z
  .object({
    state: z.enum(['available', 'unavailable']),
    source: nullableStringSchema,
    quality: nullableStringSchema,
    originalName: nullableStringSchema,
    declaredType: nullableStringSchema,
    declaredUnit: nullableStringSchema,
    temporality: nullableStringSchema,
    description: nullableStringSchema,
    sampleRole: z.literal('unknown'),
    sampleUnit: z.null()
  })
  .nullish()
  .transform(value => value ?? unavailableMetadata);

const activityTime = nonNegativeIntegerSchema.max(8.64e15).nullable();

const metricInventorySchema: z.ZodType<MetricInventory> = z
  .object({
    context: metricContextSchema
      .extend({
        collectorId: z.string().nullish(),
        instance: z.string().nullish(),
        endpoint: z.string().nullish()
      })
      .nullable(),
    source: z.literal('greptime-inventory'),
    activitySince: activityTime.optional(),
    activityState: z.enum(['ready', 'no_history', 'unavailable']).nullish(),
    limit: z.number().int().min(1).max(200),
    truncated: z.boolean(),
    items: z.array(
      z.object({
        metricName: z.string().min(1),
        family: nullableStringSchema,
        lastSampleAt: nonNegativeIntegerSchema
          .max(8.64e15)
          .nullish()
          .transform(value => value ?? null),
        activity: z.object({ lastReceivedAt: activityTime, lastQueriedAt: activityTime }).nullish(),
        originalNameAmbiguous: z.boolean().optional(),
        typeInfo: z
          .object({
            submissionType: z.enum(inventoryTypes.submissionType),
            basis: z.enum(inventoryTypes.basis),
            temporality: z.enum(inventoryTypes.temporality),
            queryValueType: z.enum(inventoryTypes.queryValueType)
          })
          .nullish(),
        metadata: metricMetadataSchema
      })
    )
  })
  .refine(inventory => inventory.items.length <= inventory.limit)
  .refine(({ items, context }) =>
    items.every(
      ({ lastSampleAt }) =>
        lastSampleAt === null ||
        ((context?.start == null || lastSampleAt >= context.start) &&
          (context?.end == null || lastSampleAt <= context.end))
    )
  );

export function parseMetricInventory(value: unknown) {
  const result = metricInventorySchema.safeParse(value);
  if (!result.success) throw new ExploreSignalContractError();
  return result.data;
}
