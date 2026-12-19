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
import { skipToken, useQuery } from '@tanstack/react-query';
import { useSession } from '@/core/auth/session-context';
import { loadMetricInventory } from '@/features/explore';
import { receiptMetricName, receiptMetricRequest } from '../model/instrumentation-receipt-metric';
import type { DetectionResponse } from '../model/instrumentation-v2-contract';

const receiptMetricKey = (scope: ReturnType<typeof receiptMetricRequest>, identity: unknown) =>
  ['instrumentation', 'receipt-metric', identity, scope] as const;

export function useReceiptMetric(detection: DetectionResponse | undefined) {
  const { session } = useSession();
  const identity = session && [session.username, session.workspaceId, session.roles];
  const scope = receiptMetricRequest(detection);
  const result = useQuery({
    queryKey: receiptMetricKey(scope, identity),
    queryFn: scope && session?.authenticated ? ({ signal }) => loadMetricInventory(scope, '', signal) : skipToken,
    retry: false,
    refetchOnWindowFocus: false
  });
  const at = detection?.signals?.metrics.lastReceivedAt;
  const name = scope && at && result.isSuccess ? receiptMetricName(scope, at, result.data) : undefined;
  return { name, loading: result.isFetching };
}
