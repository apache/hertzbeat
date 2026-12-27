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

import { useQuery } from '@tanstack/react-query';
import { useId } from 'react';
import { loadIntegrationAssets, loadIntegrationNames } from '../api/otlp-normalization';
import type { IntegrationName } from '../model/otlp-normalization';
import { servicesQueryKeys } from './services-query-keys';

export function useIntegrationNames(scope: string | undefined, page: number) {
  const instance = useId();
  return useQuery({
    queryKey: servicesQueryKeys.integrationNames(instance, scope, page),
    enabled: Boolean(scope),
    queryFn: ({ signal }) => loadIntegrationNames(scope!, page, signal),
    retry: false,
    gcTime: 0
  });
}

export function useIntegrationAssets(name: IntegrationName) {
  const instance = useId();
  return useQuery({
    queryKey: servicesQueryKeys.integrationAssets(instance, name.baseService, name.overrideService),
    queryFn: ({ signal }) => loadIntegrationAssets(name, signal),
    retry: false,
    gcTime: 0
  });
}
