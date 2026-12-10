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

import { apiMessageGet } from '@/core/http/api-message';
import { apiFetch } from '@/core/http/http-client';
import { z } from 'zod';
import { planSchema, runSchema } from '../model/inspection-plan';
export type { InspectionPlanRun } from '../model/inspection-plan';

const plansPath = '/api/browser-inspections/plans';

export const loadInspectionPlans = (signal?: AbortSignal) =>
  apiMessageGet(plansPath, signal ? { signal } : undefined).then(value => z.array(planSchema).parse(value));

export const loadInspectionPlan = (id: number, signal?: AbortSignal) =>
  apiMessageGet(`${plansPath}/${id}`, signal ? { signal } : undefined).then(value => planSchema.parse(value));

export const loadInspectionPlanRuns = (id: number, signal?: AbortSignal) =>
  apiMessageGet(`${plansPath}/${id}/runs`, signal ? { signal } : undefined).then(value =>
    z.array(runSchema).parse(value)
  );

export const loadInspectionPlanRun = (id: number, runId: string, signal?: AbortSignal) =>
  apiMessageGet(`${plansPath}/${id}/runs/${encodeURIComponent(runId)}`, signal ? { signal } : undefined).then(value =>
    runSchema.parse(value)
  );

export function buildInspectionPlanScreenshotPath(planId: number, runId: string) {
  if (!Number.isSafeInteger(planId) || planId <= 0 || !/^[a-f0-9-]{36}$/i.test(runId)) {
    throw new Error('Inspection screenshot identity is invalid');
  }
  return `${plansPath}/${planId}/runs/${encodeURIComponent(runId)}/screenshot`;
}

export const loadInspectionPlanScreenshot = (planId: number, runId: string, signal?: AbortSignal) => {
  return apiFetch(buildInspectionPlanScreenshotPath(planId, runId), signal ? { signal } : undefined).then(response => {
    if (!response.ok) throw new Error(`Screenshot request failed with status ${response.status}`);
    return response.blob();
  });
};
