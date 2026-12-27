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

export const serviceResourcePage = z.object({
  population: z.literal('database').optional(),
  hasNext: z.boolean(),
  total: z.number().int().nonnegative().nullable(),
  rows: z
    .array(
      z
        .object({
          operation: z.string().nullable(),
          resource: z.string().nullable(),
          databaseSystem: z.string().min(1).optional(),
          databaseName: z.string().optional(),
          requests: z.number().int().positive(),
          errors: z.number().int().nonnegative(),
          latencyP95Ms: z.number().nonnegative().nullable(),
          latencyP50Ms: z.number().nonnegative().nullable(),
          latencyP99Ms: z.number().nonnegative().nullable(),
          traceId: z.string().min(1),
          spanId: z.string().min(1),
          sampleTime: z.number().int().nonnegative()
        })
        .refine(row => row.errors <= row.requests)
    )
    .max(8)
});

export type ServiceResourcePage = z.infer<typeof serviceResourcePage>;
