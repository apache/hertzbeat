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

const count = z.number().int().nonnegative();
const millis = z.number().finite().nonnegative().nullable();
export const endpointLatencySchema = z
  .object({
    requests: count,
    errors: count,
    latencySamples: count,
    latencyP50Ms: millis,
    latencyP95Ms: millis,
    latencyP99Ms: millis,
    buckets: z.array(z.object({ upperMs: z.number().int().positive().nullable(), count })).max(10)
  })
  .refine(
    value =>
      value.errors <= value.requests &&
      value.latencySamples <= value.requests &&
      value.buckets.reduce((total, bucket) => total + bucket.count, 0) === value.latencySamples
  );

export type EndpointLatencyDistribution = z.output<typeof endpointLatencySchema>;
