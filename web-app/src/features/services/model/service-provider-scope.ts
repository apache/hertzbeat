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

import { servicesExactWindow, type ServiceEndpointSelection } from '@/shared/navigation/services-path';
import { type ServicesViewModel } from './services-model';

export function serviceProviderScope(state: Pick<ServicesViewModel, 'query'>) {
  const { query } = state;
  const window = servicesExactWindow(query);
  const identity = query.observed
    ? {
        serviceName: query.serviceName,
        serviceNamespace: query.serviceNamespace,
        deploymentEnvironment: query.environment
      }
    : undefined;
  if (!window || !identity?.serviceName) return undefined;
  const params = new URLSearchParams({
    start: String(window.from),
    end: String(window.to),
    serviceName: identity.serviceName
  });
  if (identity.serviceNamespace) params.set('serviceNamespace', identity.serviceNamespace);
  if (identity.deploymentEnvironment) params.set('environment', identity.deploymentEnvironment);
  return { window, params: params.toString() };
}

export function endpointSampleParams(
  state: Pick<ServicesViewModel, 'query'>,
  sample: Pick<ServiceEndpointSelection, 'traceId' | 'spanId'>
) {
  const scope = serviceProviderScope(state);
  if (!scope) return;
  const params = new URLSearchParams(scope.params);
  params.set('traceId', sample.traceId);
  params.set('spanId', sample.spanId);
  return params;
}
