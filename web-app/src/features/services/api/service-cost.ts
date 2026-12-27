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
import { ApiMessageError, apiMessageGet } from '@/core/http/api-message';
import { serviceCostSchema, type ServiceCostAllocation } from '../model/service-cost';

const endpoint = '/api/entities/services/observations/costs';

export async function loadCostConfiguration(signal: AbortSignal): Promise<boolean> {
  try {
    return z.boolean().parse(await apiMessageGet(endpoint + '/configuration', { signal }));
  } catch (error) {
    if (error instanceof ApiMessageError && error.status === 404) return false;
    throw error;
  }
}

export async function loadServiceCost(scope: string, signal: AbortSignal): Promise<ServiceCostAllocation> {
  return serviceCostSchema.parse(await apiMessageGet(endpoint + '?' + scope, { signal }));
}
