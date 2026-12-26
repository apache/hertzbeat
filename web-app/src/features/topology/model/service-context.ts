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

import { z } from 'zod';

const count = z.number().int().nonnegative();
export const objectiveWindows: readonly number[] = [1, 7, 30, 90];
const identifier = z.union([z.string().regex(/^\d+$/), count]).transform(String);
const objectiveRequests = z
  .object({
    total: count.safe(),
    errors: count.safe(),
    start: count.optional(),
    end: count.optional(),
    buckets: z
      .array(
        z
          .object({ start: count, requests: count.positive().safe(), errors: count.safe() })
          .refine(bucket => bucket.errors <= bucket.requests)
      )
      .max(25)
      .optional()
  })
  .refine(requests => requests.errors <= requests.total);
const counter = z.object({ metric: z.string(), labels: z.record(z.string(), z.string()).nullish() });
const rollup = z.enum(['AVG', 'MIN', 'MAX', 'SUM']);
const comparison = z.enum(['LT', 'LTE', 'GT', 'GTE']);
const slice = z.object({
  metric: counter,
  periodMinutes: z.union([z.literal(1), z.literal(5)]),
  within: rollup,
  across: rollup,
  comparator: comparison,
  threshold: z.number().finite()
});
const objective = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('REQUESTS') }),
  z.object({ mode: z.literal('METRIC'), good: counter, bad: counter }),
  z.object({ mode: z.literal('MONITOR'), monitorIds: z.array(identifier).min(1).max(20) }),
  z.object({ mode: z.literal('TIME_SLICE'), slice })
]);
const counterWindow = z.object({ start: count, end: count });
const events = z.number().finite().nonnegative();
const objectiveMetrics = z.discriminatedUnion('status', [
  counterWindow.extend({ status: z.literal('MEASURED'), good: events, bad: events }),
  counterWindow.extend({ status: z.literal('NO_SAMPLES'), good: events.nullable(), bad: events.nullable() }),
  counterWindow.extend({ status: z.literal('UNAVAILABLE'), good: z.null(), bad: z.null() })
]);
const uptime = {
  upMillis: count.safe(),
  downMillis: count.safe(),
  unknownMillis: count.safe()
};
const objectiveUptime = z.discriminatedUnion('status', [
  counterWindow.extend({ status: z.literal('MEASURED'), ...uptime }),
  counterWindow.extend({ status: z.literal('NO_SAMPLES'), ...uptime }),
  counterWindow.extend({
    status: z.literal('UNAVAILABLE'),
    upMillis: z.null(),
    downMillis: z.null(),
    unknownMillis: z.null()
  })
]);
export const monitorLinks = z.array(z.object({ id: identifier, name: z.string() }));
const objectiveTarget = z.object({ windowDays: count, targetBasisPoints: count.min(1).max(10_000) });
const objectiveEvidence = z.object({
  objectiveRequests: objectiveRequests.nullable(),
  objectiveMetrics: objectiveMetrics.nullish(),
  objectiveUptime: objectiveUptime.nullish()
});
export const burnRateConfiguration = z
  .object({
    enabled: z.boolean(),
    targetDays: count,
    longMinutes: count.min(60).max(2880),
    shortMinutes: count.positive(),
    threshold: z.number().finite().positive()
  })
  .refine(config => config.shortMinutes < config.longMinutes);
const burnRateBounds = z
  .object({ minimum: events, maximum: events })
  .refine(bounds => bounds.minimum <= bounds.maximum);
const burnRateEvaluation = z.object({
  end: count,
  state: z.enum(['DISABLED', 'OK', 'FIRING', 'NO_DATA', 'UNAVAILABLE']),
  longRate: burnRateBounds.nullable(),
  shortRate: burnRateBounds.nullable()
});
export const mapSettings = z.object({
  revision: count.nullable(),
  targetBasisPoints: count.min(1).max(10_000).nullable(),
  windowDays: count.nullable(),
  componentId: identifier.nullable(),
  objective: objective.nullish(),
  burnRate: burnRateConfiguration.nullish(),
  additionalTargets: z
    .array(objectiveTarget)
    .max(objectiveWindows.length - 1)
    .nullish()
});
export const serviceContext = z.object({
  settings: mapSettings,
  componentName: z.string().nullable(),
  deployments: z.array(z.object({ time: count, version: z.string().nullable(), logUid: z.string().nullable() })),
  monitors: monitorLinks.max(6).optional(),
  moreMonitors: z.boolean().optional(),
  monitoring: z
    .object({
      monitorTotal: count,
      monitorUpCount: count,
      monitorDownCount: count,
      monitorPausedCount: count,
      activeAlertCount: count
    })
    .nullable(),
  versions: z.array(z.object({ version: z.string(), firstSeen: count, lastSeen: count })),
  failures: z.array(
    z.object({
      operation: z.string(),
      kind: z.string(),
      occurrences: count,
      traceId: z.string(),
      spanId: z.string(),
      seenAt: count
    })
  ),
  incidents: z.array(
    z.object({
      id: identifier,
      name: z.string(),
      state: z.number().int().min(-1).max(3),
      startTime: count,
      endTime: count.nullable()
    })
  ),
  ...objectiveEvidence.shape,
  burnRate: burnRateEvaluation.nullish(),
  additionalObjectives: z
    .array(z.object({ target: objectiveTarget, evidence: objectiveEvidence }))
    .max(objectiveWindows.length - 1)
    .optional()
});
export const componentOptions = z.array(z.object({ info: z.object({ id: identifier, name: z.string() }) }));
export type MapSettings = z.output<typeof mapSettings>;
export type ServiceContext = z.output<typeof serviceContext>;
export type ObjectiveDefinition = z.output<typeof objective>;
export type ObjectiveMode = ObjectiveDefinition['mode'];
export type ObjectiveEvidence = z.output<typeof objectiveEvidence>;
export type BurnRateConfiguration = z.output<typeof burnRateConfiguration>;
export type BurnRateEvaluation = z.output<typeof burnRateEvaluation>;

export type MonitorObjectiveChoices = {
  options: { value: string; label: string }[];
  failed: boolean;
  loading: boolean;
  search: (value: string) => void;
};

/** Deployment events are already scoped to the selected window by the context read. */
export function hasDeploymentEvidence(context: ServiceContext): boolean {
  return context.deployments.length > 0;
}

/** Incident states 0-2 are investigating, identified and monitoring; 3 is resolved and -1 is unknown. */
export function hasOpenIncident(context: ServiceContext): boolean {
  return context.incidents.some(incident => incident.state >= 0 && incident.state <= 2);
}

/** An objective row is meaningful only when both a target and a rolling window are configured. */
export function hasConfiguredObjective(context: ServiceContext): boolean {
  return context.settings.targetBasisPoints !== null && context.settings.windowDays !== null;
}
