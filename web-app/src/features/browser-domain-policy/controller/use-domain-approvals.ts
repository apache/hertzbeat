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
import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { domainPolicyFailure, loadDomainApprovals } from '../api/domain-policy-api';
import { domainPolicyPollMs, visibleDomainPending } from '../model/domain-policy';
import type {
  DomainApprovalBinding,
  DomainApprovals,
  DomainApprovalsView,
  DomainFailure
} from '../model/domain-policy';
import { domainPolicyQueryKeys } from '../model/domain-policy-query-keys';
import { useDomainPolicyAccess } from './use-domain-policy-access';
import { useDomainOperation } from './use-domain-operation';
import { useDomainDecision } from './use-domain-decision';

export function useDomainApprovals(binding: DomainApprovalBinding, active: boolean): DomainApprovalsView {
  const access = useDomainPolicyAccess();
  const operation = useDomainOperation(JSON.stringify([access.identity, binding, active]));
  const failureRevision = useRef<object>({});
  const query = usePendingApprovals(binding, active, access, operation, failureRevision);
  const consumed = useMemo(() => ({ scope: operation.scope, requests: new Set<string>() }), [operation.scope]);
  const pending = query.data?.pending.filter(item => !consumed.requests.has(item.requestId));
  const data = query.data && { ...query.data, pending: pending ?? [] };
  const now = useApprovalClock(active);
  const error = approvalFailure(operation.failure, query.error);
  const kind = approvalKind(active, access, query.isPending, data, error, now);
  const refresh = () => {
    if (operation.isCurrent() && active && access.canUse) void query.refetch();
  };
  const decision = useDomainDecision({ binding, data, kind, consumed, operation, failureRevision, refresh });
  return {
    kind,
    capability: query.data?.capability,
    pending: kind === 'ready' && data ? visibleDomainPending(data, now, consumed.requests) : [],
    busyRequestId: decision.busyRequestId,
    retryNavigation: decision.retryNavigation && !error,
    error,
    refresh,
    decide: decision.decide
  };
}

function approvalKind(
  active: boolean,
  access: ReturnType<typeof useDomainPolicyAccess>,
  loading: boolean,
  data: DomainApprovals | undefined,
  error: DomainFailure | undefined,
  now: number
): DomainApprovalsView['kind'] {
  const failure = error?.kind;
  if (!active) return 'inactive';
  if (access.loading) return 'loading';
  if (!access.canUse) return 'permission';
  if (failure === 'permission') return 'permission';
  if (failure === 'closed') return 'closed';
  if (snapshotKind(data, now) === 'closed') return 'closed';
  if (failure === 'expired' || failure === 'conflict') return 'waiting';
  if (loading) return 'loading';
  return snapshotKind(data, now);
}
function snapshotKind(data: DomainApprovals | undefined, now: number): DomainApprovalsView['kind'] {
  if (!data) return 'error';
  if (data.status === 'CLOSED' || data.expiresAt <= now) return 'closed';
  if (data.capability !== 'VERIFIED' || data.status === 'UNSUPPORTED') return 'unsupported';
  return visibleDomainPending(data, now).length ? 'ready' : 'waiting';
}
function useApprovalClock(active: boolean) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

function approvalFailure(operationError: DomainFailure | undefined, queryError: unknown) {
  const failure = queryError ? domainPolicyFailure(queryError) : undefined;
  return failure?.kind === 'closed' || failure?.kind === 'permission' ? failure : (operationError ?? failure);
}

function usePendingApprovals(
  binding: DomainApprovalBinding,
  active: boolean,
  access: ReturnType<typeof useDomainPolicyAccess>,
  operation: ReturnType<typeof useDomainOperation>,
  failureRevision: { current: object }
) {
  return useQuery({
    queryKey: domainPolicyQueryKeys.pending(access.identity, binding, active),
    queryFn: async ({ signal }) => {
      const revision = failureRevision.current;
      const value = await loadDomainApprovals(binding, signal);
      // A read begun before a failed decision cannot acknowledge that later failure.
      if (!signal.aborted && revision === failureRevision.current && operation.isCurrent()) {
        operation.clearFailure('expired');
        operation.clearFailure('conflict');
      }
      return value;
    },
    enabled: active && access.canUse,
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchInterval: value =>
      value.state.error && domainPolicyFailure(value.state.error).kind === 'closed' ? false : domainPolicyPollMs
  });
}
