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

export const serviceCostCategories = ['cpu', 'memory', 'gpu', 'storage', 'network', 'loadBalancer', 'other'] as const;
const amount = z.number().finite();
export const serviceCostSchema = z.object({
  currency: z.string().regex(/^[A-Z]{3}$/),
  total: amount.nullable(),
  breakdown: z.partialRecord(z.enum(serviceCostCategories), amount),
  containerCount: z.number().int().nonnegative()
});
export type ServiceCostAllocation = z.output<typeof serviceCostSchema>;
