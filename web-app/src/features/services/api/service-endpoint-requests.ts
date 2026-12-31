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

import { apiMessageGet } from '@/core/http/api-message';
import { endpointDependencyPage, endpointRequestPage } from '../model/endpoint-requests';
import { endpointFlowSchema } from '../model/endpoint-flow';

export async function loadEndpointRequests(scope: string, signal: AbortSignal) {
  const result = await apiMessageGet('/api/entities/services/observations/operation-requests?' + scope, { signal });
  return endpointRequestPage.parse(result);
}

export async function loadEndpointDependencies(scope: string, signal: AbortSignal) {
  const result = await apiMessageGet('/api/entities/services/observations/operation-dependencies?' + scope, { signal });
  return endpointDependencyPage.parse(result);
}

export async function loadEndpointFlow(scope: string, signal: AbortSignal) {
  return endpointFlowSchema.parse(
    await apiMessageGet('/api/entities/services/observations/operation-flow?' + scope, { signal })
  );
}
