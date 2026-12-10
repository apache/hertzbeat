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

export const planSchema = z.object({
  id: z.number().int().positive(),
  name: z.string(),
  targetUrl: z.string(),
  schemaVersion: z.number().int(),
  planVersion: z.number().int(),
  timeoutMs: z.number().int(),
  workflowJson: z.string(),
  createdAt: z.number().int(),
  updatedAt: z.number().int()
});

export const runSchema = z.object({
  id: z.string().uuid(),
  planId: z.number().int().positive(),
  planVersion: z.number().int(),
  startedAt: z.number().int(),
  finishedAt: z.number().int().nullable(),
  status: z.enum(['RUNNING', 'PASSED', 'FAILED', 'ERROR']),
  durationMs: z.number().int().nullable(),
  failureKind: z.string().nullable(),
  stage: z.string().nullable(),
  stepResultsJson: z.string().nullable(),
  definitionSnapshot: z.string(),
  screenshotRunId: z.string().nullable(),
  artifactStatus: z.string().nullable(),
  reportStatus: z.string().nullable(),
  cleanupStatus: z.string().nullable(),
  configRevision: z.string().nullable(),
  executionMode: z.string().nullable(),
  modelRequestsUsed: z.number().int().nullable(),
  modelRequestBudget: z.number().int().nullable()
});

export type InspectionPlan = z.infer<typeof planSchema>;
export type InspectionPlanRun = z.infer<typeof runSchema>;
