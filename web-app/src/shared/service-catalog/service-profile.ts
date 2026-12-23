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

export const servicesQueryRoot = ['services'] as const;
export const servicePerformanceQueryKey = [...servicesQueryRoot, 'performance'] as const;

export const serviceProfileSchema = z.object({
  technology: z.string().nullable(),
  team: z.string().nullable(),
  application: z.string().nullable(),
  health: z.string().nullish(),
  monitorHealth: z.string().nullish(),
  owner: z.string().nullish(),
  healthSource: z.enum(['alert', 'monitor', 'incident']).nullable(),
  evaluatedAt: z.number().int().nullable(),
  lastTraceAt: z.number().int().nonnegative().nullish(),
  lastDeploymentAt: z.number().int().nonnegative().nullish(),
  incidentState: z.enum(['ongoing', 'resolved']).nullish()
});

export type ServiceProfile = z.output<typeof serviceProfileSchema>;

export function serviceProfileHealth(profile?: Pick<ServiceProfile, 'healthSource' | 'health'> | null) {
  return profile?.healthSource ? (profile.health ?? 'unknown') : 'unknown';
}
