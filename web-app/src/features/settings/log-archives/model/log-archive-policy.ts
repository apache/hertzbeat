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

const revision = z.number().int().nonnegative().safe();
const timestamp = revision.max(8_640_000_000_000_000);
const rule = z.object({ name: z.string(), query: z.string() });
const delivery = z.object({
  state: z.enum(['unobserved', 'written', 'already_present', 'failed']),
  reason: z.string().nullable(),
  attemptedAt: timestamp.nullable(),
  objectKey: z.string().nullable(),
  lastSuccessAt: timestamp.nullable()
});
export const archivePolicySchema = z.object({
  workspace: z.string().min(1),
  destination: z.string().nullable(),
  policy: z.object({ revision, rules: z.array(rule).max(32), deliveries: z.record(z.string(), delivery) })
});
export type ArchiveRule = z.infer<typeof rule>;
export type ArchivePolicy = z.infer<typeof archivePolicySchema>;
