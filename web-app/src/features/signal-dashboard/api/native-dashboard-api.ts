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
import { apiMessageGet } from '@/core/http/api-message';

const root = '/api/signal/dashboard-monitors';
const target = z.object({
  id: z.number().int().safe().positive(),
  name: z.string(),
  app: z.string(),
  instance: z.string().nullable()
});
const field = z.object({ key: z.string(), names: z.record(z.string(), z.string()), unit: z.string().nullable() });
const catalog = z.array(
  z.object({
    key: z.string(),
    names: z.record(z.string(), z.string()),
    fields: z.array(field),
    dimensions: z.array(field)
  })
);
export type DashboardMonitor = z.infer<typeof target>;
export async function findDashboardMonitors(
  app: string | undefined,
  search: string,
  page: number,
  signal: AbortSignal
) {
  const params = new URLSearchParams({ search, page: String(page) });
  if (app) params.set('app', app);
  return target.array().parse(await apiMessageGet(root + '?' + params.toString(), { signal }));
}
export async function getDashboardMonitor(id: number, signal: AbortSignal) {
  return target.parse(await apiMessageGet(root + '/' + id, { signal }));
}
export async function getDashboardMetricCatalog(id: number, signal: AbortSignal) {
  return catalog.parse(await apiMessageGet(root + '/' + id + '/catalog', { signal }));
}
