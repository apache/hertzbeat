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

import { skipToken, useQuery } from '@tanstack/react-query';
import { ApiMessageError } from '@/core/http/api-message';
import { externalLogSources, searchExternalLogs } from '../api/federated-log-api';
import type { ExternalLogQuery } from '../model/federated-log';

const federatedLogQueryKeys = {
  externalLogSources: (identity: string) => ['explore-external-tables', identity] as const,
  externalLogSearch: (identity: string, request: ExternalLogQuery | undefined) =>
    ['explore-external-table-results', identity, request] as const
};

export function useFederatedLogSearch(identity: string, request: ExternalLogQuery | undefined) {
  const sources = useQuery({
    queryKey: federatedLogQueryKeys.externalLogSources(identity),
    queryFn: ({ signal }) => externalLogSources(signal),
    retry: false
  });
  const result = useQuery({
    queryKey: federatedLogQueryKeys.externalLogSearch(identity, request),
    queryFn: request ? ({ signal }) => searchExternalLogs(request, signal) : skipToken,
    enabled: request != null,
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false
  });
  return { sources, result, errorCode: result.error instanceof ApiMessageError ? result.error.message : '' };
}
