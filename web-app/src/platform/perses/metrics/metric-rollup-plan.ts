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
import { calendarRangeMs, metricDayMs } from '@/shared/time/metric-calendar-range';

export const rollupPrefix = 'rollup_v2:';
export const metricPointsPerSeries = 1_200;
export const rollupAggregations = ['avg', 'sum', 'min', 'max', 'count'] as const;
export const weekDays = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] as const;
const seconds = z.number().int().min(1).max(86_400);
const outerAggregation = z.string().max(10);
const layerSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('time'), aggregation: outerAggregation, intervalSeconds: seconds }).strict(),
  z.object({ kind: z.literal('space'), aggregation: outerAggregation, groupBy: z.string().max(256) }).strict()
]);
const fields = { aggregation: z.enum(rollupAggregations), layers: z.array(layerSchema).max(3).optional() };
export const rollupPlanSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('fixed'), ...fields, intervalSeconds: seconds }).strict(),
  z.object({ mode: z.literal('moving'), ...fields, intervalSeconds: seconds }).strict(),
  z
    .object({
      mode: z.literal('calendar'),
      ...fields,
      unit: z.enum(['day', 'week', 'month']),
      alignment: z.string().max(16),
      timeZone: z.string().max(100)
    })
    .strict()
]);
export type RollupPlan = z.infer<typeof rollupPlanSchema>;
export type RollupLayer = z.infer<typeof layerSchema>;

function calendarAligned(plan: Extract<RollupPlan, { mode: 'calendar' }>) {
  if (!/^[A-Za-z][A-Za-z0-9_+./-]*$/u.test(plan.timeZone)) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: plan.timeZone });
  } catch {
    return false;
  }
  if (plan.unit === 'day') return /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/u.test(plan.alignment);
  if (plan.unit === 'week') return weekDays.some(day => day === plan.alignment);
  return /^(?:[1-9]|[12][0-9]|3[01])$/u.test(plan.alignment);
}

export function rollupOutputStep(plan: RollupPlan, step?: string) {
  if (plan.mode === 'calendar') return undefined;
  if (plan.mode === 'moving') return step;
  return (
    plan.layers
      ?.slice()
      .reverse()
      .find(layer => layer.kind === 'time')?.intervalSeconds ?? plan.intervalSeconds
  );
}

function validLayers(plan: RollupPlan) {
  let width = plan.mode === 'calendar' ? 0 : plan.intervalSeconds;
  return (plan.layers ?? []).every(layer => {
    if (!/^(?:avg|sum|min|max|count|stddev|p(?:100|(?:0|[1-9][0-9]?)(?:\.[0-9]{1,2})?))$/u.test(layer.aggregation))
      return false;
    if (layer.kind === 'space')
      return /^[A-Za-z_][A-Za-z0-9_]*(?:\s*,\s*[A-Za-z_][A-Za-z0-9_]*){0,7}$/u.test(layer.groupBy);
    if (plan.mode !== 'fixed' || layer.intervalSeconds <= width) return false;
    width = layer.intervalSeconds;
    return true;
  });
}

export function readRollupControl(control: string) {
  if (!control.startsWith(rollupPrefix) || control.length > 2048) return undefined;
  try {
    const parsed = rollupPlanSchema.safeParse(JSON.parse(control.slice(rollupPrefix.length)));
    if (parsed.success && validLayers(parsed.data) && (parsed.data.mode !== 'calendar' || calendarAligned(parsed.data)))
      return parsed.data;
  } catch {
    return undefined;
  }
  return undefined;
}

/** Multi-day fixed queries bound their first aggregation as well as the final result. */
export function metricControlWindowLimit(control: string | undefined) {
  const prefix = 'rollup_samples:';
  const temporal = control?.startsWith(prefix) ? control.slice(prefix.length) : control;
  const plan = temporal && readRollupControl(temporal);
  if (!plan) return metricDayMs;
  if (plan.mode === 'calendar') return calendarRangeMs;
  if (plan.mode !== 'fixed') return metricDayMs;
  return Math.max(metricDayMs, Math.min(calendarRangeMs, (metricPointsPerSeries - 1) * plan.intervalSeconds * 1000));
}

export function validRollupRow(plan: RollupPlan, groupBy?: string, step?: string) {
  if (!validLayers(plan) || (plan.mode === 'calendar' && !calendarAligned(plan))) return false;
  if (!validSpaceLayers(plan.layers ?? [], groupBy)) return false;
  if (plan.mode === 'moving')
    return Number(step) > 0 && Number(step) <= 86400 && Math.ceil(plan.intervalSeconds / Number(step)) <= 1200;
  return !step?.trim() || (plan.mode === 'fixed' && Number(step) === rollupOutputStep(plan));
}

function validSpaceLayers(layers: RollupLayer[], groupBy?: string) {
  let groups = groupBy?.trim() ? groupBy.split(',').map(key => key.trim()) : [];
  if (groups.includes('') || new Set(groups).size !== groups.length) return false;
  for (const layer of layers) {
    if (layer.kind !== 'space') continue;
    const next = layer.groupBy.split(',').map(key => key.trim());
    if (next.length >= groups.length || new Set(next).size !== next.length || !next.every(key => groups.includes(key)))
      return false;
    groups = next;
  }
  return true;
}
