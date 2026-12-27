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

import type { RowRequest } from '../model/dashboard-http-action';
import { z } from 'zod';
import { apiMessageGet, apiMessagePost } from '@/core/http/api-message';

const base = '/api/signal/dashboard-actions/';
const target = z.object({
  url: z.string(),
  methods: z.array(z.string()),
  headers: z.array(z.string()),
  credentialRefs: z.array(z.string())
});
const preview = z.object({
  method: z.string(),
  url: z.string(),
  headers: z.record(z.string(), z.string()),
  body: z.string()
});
const receipt = z.object({ status: z.number().int(), elapsedMs: z.number(), result: z.record(z.string(), z.string()) });
export async function dashboardActionTargets(signal: AbortSignal) {
  return target.array().parse(await apiMessageGet(base + 'targets', { signal }));
}
export type ActionPreview = z.infer<typeof preview>;
export type ActionReceipt = z.infer<typeof receipt>;
export async function previewDashboardAction(request: RowRequest) {
  return preview.parse(await apiMessagePost(base + ('action' in request ? 'preview' : 'saved-preview'), request));
}
export async function sendDashboardAction(request: RowRequest) {
  return receipt.parse(await apiMessagePost(base + ('action' in request ? 'test' : 'execute'), request));
}
