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
import { useState } from 'react';
import { decideDomainApproval } from '../api/domain-policy-api';
import { canDecideDomain } from '../model/domain-policy';
import type { DomainApprovalBinding, DomainApprovals, DomainApprovalsView } from '../model/domain-policy';
import type { useDomainOperation } from './use-domain-operation';

type Options = {
  binding: DomainApprovalBinding;
  data: DomainApprovals | undefined;
  kind: DomainApprovalsView['kind'];
  consumed: { scope: object; requests: Set<string> };
  operation: ReturnType<typeof useDomainOperation>;
  failureRevision: { current: object };
  refresh: () => void;
};
export function useDomainDecision({ binding, data, kind, consumed, operation, failureRevision, refresh }: Options) {
  const [busyRequestId, setBusyRequestId] = useState<string>();
  const [retryScope, setRetryScope] = useState<object>();
  const decide: DomainApprovalsView['decide'] = async (requestId, choice) => {
    const pending = data?.pending.find(item => item.requestId === requestId);
    if (
      !operation.isCurrent() ||
      kind !== 'ready' ||
      consumed.requests.has(requestId) ||
      !pending ||
      !data ||
      !canDecideDomain(data, pending, Date.now(), choice)
    )
      return;
    setBusyRequestId(requestId);
    setRetryScope(undefined);
    await operation.run(
      () => decideDomainApproval(binding, requestId, choice, data.policyRevision),
      receipt => {
        consumed.requests.add(requestId);
        setRetryScope(
          receipt.outcome === 'ALLOW' && receipt.authorizationState === 'SYNCED' ? consumed.scope : undefined
        );
        if (receipt.authorizationState === 'CLOSED') operation.report({ kind: 'closed', code: receipt.code });
        else if (receipt.authorizationState === 'STALE' || receipt.outcome === 'PENDING')
          operation.report({ kind: 'expired', code: receipt.code });
        else if (receipt.outcome !== (choice.includes('ALLOW') ? 'ALLOW' : 'DENY'))
          operation.report({ kind: 'blocked', code: receipt.code });
        refresh();
      },
      failure => {
        if (failure.kind === 'expired') consumed.requests.add(requestId);
        failureRevision.current = {};
        refresh();
      }
    );
  };
  return {
    decide,
    busyRequestId: operation.busy ? busyRequestId : undefined,
    retryNavigation: retryScope === operation.scope
  };
}
