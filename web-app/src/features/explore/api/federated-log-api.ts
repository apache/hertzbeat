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

import { z } from 'zod';
import { apiMessageGet } from '@/core/http/api-message';

import type { ExternalLogQuery, ExternalLogResult } from '../model/federated-log';

const externalSourceId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/);
const row = z.object({
  uid: z.string(),
  domain: externalSourceId,
  timeNs: z.string().regex(/^\d+$/),
  service: z.string(),
  status: z.string(),
  raw: z.string(),
  conflict: z.boolean(),
  sources: z.record(externalSourceId, z.number().int().positive())
});
const externalLogResult = z.object({
  deliveries: z.number().int().nonnegative(),
  conflictingIdentities: z.number().int().nonnegative(),
  records: z.array(row)
}) satisfies z.ZodType<ExternalLogResult>;

const base = '/api/logs/federated';

export async function externalLogSources(signal: AbortSignal) {
  return z.array(externalSourceId).parse(await apiMessageGet(base + '/sources', { signal }));
}

export async function searchExternalLogs(query: ExternalLogQuery, signal: AbortSignal) {
  const params = new URLSearchParams({
    start: String(query.start),
    end: String(query.end),
    service: query.service,
    status: query.status
  });
  query.ids.forEach(id => params.append('id', id));
  return externalLogResult.parse(
    await apiMessageGet(base + '/search?' + params.toString(), { signal, preserveErrorEnvelope: true })
  );
}
