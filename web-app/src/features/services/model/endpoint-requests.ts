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

const sample = z.object({
  traceId: z.string().regex(/^[0-9a-f]{32}$/u),
  spanId: z.string().regex(/^[0-9a-f]{16}$/u),
  sampleTime: z.number().int().nonnegative().safe()
});

const endpointRequest = sample.extend({
  durationMs: z.number().nonnegative().finite().nullable(),
  error: z.boolean()
});

export const endpointRequestPage = z
  .object({
    observed: z.boolean(),
    resource: z.string().nullable(),
    rows: z.array(endpointRequest).max(8),
    hasNext: z.boolean()
  })
  .refine(page => page.observed || (page.rows.length === 0 && page.resource === null && !page.hasNext));

export type EndpointRequestPage = z.output<typeof endpointRequestPage>;
export type EndpointRequest = z.output<typeof endpointRequest>;

const dependency = sample.extend({
  service: z.string().min(1),
  namespace: z.string().nullable(),
  environment: z.string().nullable(),
  operation: z.string().nullable(),
  resource: z.string().nullable(),
  evidence: z.string().min(1),
  calls: z.number().int().positive().safe()
});

export const endpointDependencyPage = z.object({ rows: z.array(dependency).max(8), hasNext: z.boolean() });
export type EndpointDependencyPage = z.output<typeof endpointDependencyPage>;
export type EndpointDependency = z.output<typeof dependency>;
