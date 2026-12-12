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
import { apiMessageGet, apiMessagePostWithErrorEnvelope } from '@/core/http/api-message';
const schedule = z.object({
  configuration: z.object({
    workflowId: z.string(),
    version: z.number(),
    workflowRef: z.string(),
    enabled: z.boolean(),
    intervalMs: z.number(),
    inputsJson: z.string(),
    timeoutMs: z.number(),
    nextFireAt: z.number().nullable()
  }),
  dispatchEnabled: z.boolean(),
  occurrences: z.array(
    z.object({
      id: z.string(),
      workflowRef: z.string(),
      scheduledAt: z.number(),
      status: z.string(),
      runId: z.string().nullable(),
      errorCode: z.string().nullable()
    })
  )
});
const path = (id: string) => `/api/inspection-workflows/${encodeURIComponent(id)}/schedule`;
export const loadSchedule = (id: string) => apiMessageGet(path(id)).then(value => schedule.parse(value));
export type ScheduleWrite = {
  expectedVersion: number;
  workflowRef: string;
  enabled: boolean;
  intervalMs: number;
  inputsJson: string;
  timeoutMs: number;
  chatgptAuthorizationConfirmed?: boolean;
  chatgptAuthorizationFingerprint?: string;
};
export const applySchedule = (id: string, input: ScheduleWrite) =>
  apiMessagePostWithErrorEnvelope(path(id), input).then(value => schedule.parse(value));
const scheduleAuthorizationPreview = z
  .object({
    required: z.boolean(),
    fingerprint: z.string().max(256),
    workflowRef: z.string().min(1),
    configVersion: z.number().int().positive(),
    profiles: z.array(
      z
        .object({
          revisionId: z.string().min(1),
          name: z.string(),
          model: z.string().min(1),
          connectionId: z.string().min(1),
          connectionLabel: z.string().min(1)
        })
        .strict()
    )
  })
  .strict()
  .refine(value =>
    value.required ? Boolean(value.fingerprint) && value.profiles.length > 0 : value.profiles.length === 0
  );
export const previewScheduleAuthorization = (
  id: string,
  input: Omit<ScheduleWrite, 'enabled' | 'chatgptAuthorizationConfirmed' | 'chatgptAuthorizationFingerprint'>
) =>
  apiMessagePostWithErrorEnvelope(`${path(id)}/chatgpt-authorization-preview`, input).then(value =>
    scheduleAuthorizationPreview.parse(value)
  );
