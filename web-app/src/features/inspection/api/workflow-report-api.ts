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
import type { TrajectoryData } from '../model/workflow-trajectory-contract';
import { apiFetch } from '@/core/http/http-client';
import { apiMessageGet } from '@/core/http/api-message';
const step = z.object({
  index: z.number(),
  type: z.string(),
  instruction: z.string(),
  status: z.string(),
  durationMs: z.number().optional(),
  errorCode: z.string(),
  observed: z.string()
});
const entry = z.object({
  nodeId: z.string(),
  nodeRunId: z.string(),
  workflowRef: z.string(),
  invocationId: z.string().optional(),
  parentInvocationId: z.string().optional(),
  executionScopeId: z.string().optional(),
  action: z.string(),
  title: z.string(),
  titleKey: z.string().optional(),
  state: z.string(),
  createdAt: z.number(),
  durationMs: z.number().optional(),
  outcome: z.string().optional(),
  target: z.string().optional(),
  expected: z.string().optional(),
  observed: z.string().optional(),
  text: z.string().optional(),
  errorCode: z.string(),
  screenshotRef: z.string().optional(),
  executionMode: z.string().optional(),
  cleanupStatus: z.string().optional(),
  reportStatus: z.string().optional(),
  artifactStatus: z.string().optional(),
  stage: z.string().optional(),
  modelRequestsUsed: z.number().int().nonnegative().nullable().optional(),
  steps: z.array(step).optional()
});
const report = z.object({
  name: z.string(),
  counts: z.object({ passed: z.number(), failed: z.number(), incomplete: z.number() }),
  checks: z.array(entry),
  deliveries: z.array(entry)
});

const loginEvidence = z.object({
  network: z
    .object({
      reason: z.enum([
        'LOGIN_NETWORK_ORIGIN_BLOCKED',
        'LOGIN_SENSITIVE_CONTENT',
        'LOGIN_FIELDS_INVALID',
        'LOGIN_FAILED'
      ]),
      method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'OTHER']),
      resourceType: z.enum([
        'document',
        'script',
        'stylesheet',
        'image',
        'font',
        'media',
        'xhr',
        'fetch',
        'ping',
        'other'
      ]),
      outcome: z.enum(['BLOCKED_RESOURCE', 'BLOCKED_LOGIN']),
      origin: z
        .string()
        .max(300)
        .refine(value => {
          try {
            const url = new URL(value);
            return ['http:', 'https:'].includes(url.protocol) && url.origin === value;
          } catch {
            return false;
          }
        })
        .optional()
        .catch(undefined),
      navigation: z.boolean().optional().catch(undefined),
      firstBlockedAt: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional().catch(undefined),
      phase: z
        .enum([
          'login-navigation',
          'login-validation',
          'login-challenge-check',
          'login-discovery',
          'login-candidates',
          'login-selection',
          'login-controls',
          'login-credential-release',
          'login-account-fill',
          'login-password-fill',
          'login-submit',
          'login-success-check',
          'login-sanitization'
        ])
        .optional()
        .catch(undefined)
    })
    .optional(),
  startedAt: z.number().nonnegative(),
  captureDurationMs: z.number().int().nonnegative().optional().catch(undefined),
  challenge: z.enum(['UNKNOWN', 'DETECTED']),
  screenshotStatus: z.enum([
    'COMPLETE',
    'SECRET_PHASE',
    'PREFILLED_FIELDS',
    'NOT_CAPTURED',
    'SIZE_LIMIT',
    'CAPTURE_FAILED'
  ]),
  screenshotRef: z
    .string()
    .regex(/^[a-f0-9-]{36}\.png$/)
    .optional(),
  controls: z
    .array(
      z.object({
        role: z.string(),
        ref: z.string(),
        type: z.string(),
        rect: z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }).nullable().optional()
      })
    )
    .max(40)
});
const trajectoryStep = step.extend({ evidence: loginEvidence.optional() }).transform(phase => {
  const captureDurationMs = phase.evidence?.captureDurationMs;
  if (captureDurationMs === undefined || phase.durationMs === undefined || captureDurationMs > phase.durationMs) {
    delete phase.evidence?.captureDurationMs;
  }
  return phase;
});
const trajectoryEntry = entry.extend({ steps: z.array(trajectoryStep).optional() });
export const trajectorySchema = report.extend({
  checks: z.array(trajectoryEntry),
  deliveries: z.array(trajectoryEntry)
});
export async function loadRunTrajectory(id: string): Promise<TrajectoryData> {
  const response = await apiFetch(`/api/inspection-workflows/runs/${encodeURIComponent(id)}/trajectory`);
  if (!response.ok) throw new Error('REPORT_UNAVAILABLE');
  return trajectorySchema.parse(await response.json());
}

export async function loadRunReport(id: string) {
  const response = await apiFetch(`/api/inspection-workflows/runs/${encodeURIComponent(id)}/report-data`);
  if (!response.ok) throw new Error('REPORT_UNAVAILABLE');
  return report.parse(await response.json());
}
export async function loadReadableReport(id: string, locale: string) {
  const response = await apiFetch(
    `/api/inspection-workflows/runs/${encodeURIComponent(id)}/report?locale=${encodeURIComponent(locale)}`
  );
  if (!response.ok) throw new Error('REPORT_UNAVAILABLE');
  return response.text();
}
export const loadRunEvents = (id: string) =>
  apiMessageGet(`/api/inspection-workflows/runs/${encodeURIComponent(id)}/events`).then(value =>
    z
      .array(
        z.object({
          sequence: z.number(),
          type: z.string(),
          nodeId: z.string().nullable(),
          nodeRunId: z.string().nullable(),
          containerId: z.string().nullable(),
          createdAt: z.number()
        })
      )
      .parse(value)
  );
