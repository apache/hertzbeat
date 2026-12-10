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
import { apiMessageGet, apiMessagePost } from '@/core/http/api-message';
import type { DeletionPreview, DeletionJob, PublishedRevision } from '../model/workflow-maintenance';
const maintenancePath = '/api/inspection-workflows';
const job = z.object({
  id: z.string().uuid(),
  kind: z.string(),
  runIds: z.array(z.string().uuid()),
  checkpointIds: z.array(z.string().uuid()),
  state: z.enum(['PREPARED', 'FILES_PENDING', 'DONE'])
});
const preview = z.object({
  id: z.string().uuid(),
  name: z.string(),
  runs: z.number().int().nonnegative(),
  versions: z.number().int().nonnegative(),
  checkpoints: z.number().int().nonnegative(),
  scheduleEnabled: z.boolean(),
  token: z.string()
});
const revision = z.object({
  reference: z.string(),
  version: z.number().int().positive(),
  name: z.string(),
  createdAt: z.number(),
  retired: z.boolean()
});
const historyRun = z.object({
  id: z.string().uuid(),
  status: z.string(),
  processCleaned: z.boolean(),
  createdAt: z.number()
});
export const loadDeletionPreview = (id: string): Promise<DeletionPreview> =>
  apiMessageGet(`${maintenancePath}/${encodeURIComponent(id)}/deletion-preview`).then(value => preview.parse(value));
export const loadPublishedRevisions = (id: string): Promise<PublishedRevision[]> =>
  apiMessageGet(`${maintenancePath}/${encodeURIComponent(id)}/versions`).then(value => z.array(revision).parse(value));
export const loadDeletionJobs = (): Promise<DeletionJob[]> =>
  apiMessageGet(`${maintenancePath}/deletions`).then(value => z.array(job).parse(value));
export const deleteWorkflow = (
  requestId: string,
  id: string,
  token: string,
  stopSchedule: boolean
): Promise<DeletionJob> =>
  apiMessagePost(`${maintenancePath}/${encodeURIComponent(id)}/delete`, { requestId, token, stopSchedule }).then(
    value => job.parse(value)
  );
export const deleteWorkflowRuns = (requestId: string, runIds: string[]): Promise<DeletionJob> =>
  apiMessagePost(`${maintenancePath}/runs/delete`, { requestId, runIds }).then(value => job.parse(value));
export const retireWorkflowRevision = (reference: string) =>
  apiMessagePost(`${maintenancePath}/versions/${encodeURIComponent(reference)}/retire`, {});
export const retryDeletion = (id: string): Promise<DeletionJob> =>
  apiMessagePost(`${maintenancePath}/deletions/${encodeURIComponent(id)}/retry`, {}).then(value => job.parse(value));
export const loadMaintenanceHistory = (id: string, page: number) =>
  apiMessageGet(`${maintenancePath}/${encodeURIComponent(id)}/history?page=${page}`).then(value =>
    z.object({ items: z.array(historyRun), total: z.number().int().nonnegative() }).parse(value)
  );
