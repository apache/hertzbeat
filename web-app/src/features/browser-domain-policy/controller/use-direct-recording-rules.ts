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
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { reviewDirectRecordingRules, revokeDirectRecordingRule } from '../api/direct-recording-rules-api';
import { domainPolicyFailure } from '../api/domain-policy-api';
import { directRecordingOrigin } from '../model/direct-recording-rules';
import type { DirectRecordingRulesView } from '../model/direct-recording-rules';
import { domainPolicyQueryKeys } from '../model/domain-policy-query-keys';
import { useDomainPolicyAccess } from './use-domain-policy-access';
import { useDomainOperation } from './use-domain-operation';

export function useDirectRecordingRules(target: string, active: boolean): DirectRecordingRulesView {
  const access = useDomainPolicyAccess();
  const origin = directRecordingOrigin(target);
  const scope = JSON.stringify([access.identity, origin, active]);
  const [openedScope, setOpenedScope] = useState('');
  const opened = active && openedScope === scope;
  const enabled = opened && access.canUse && Boolean(origin);
  const queryKey = domainPolicyQueryKeys.directRecording(access.identity, origin ?? '');
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => reviewDirectRecordingRules(origin!, signal),
    enabled,
    retry: false,
    staleTime: 0,
    gcTime: 0
  });
  const client = useQueryClient();
  const operation = useDomainOperation(scope);
  const refresh = () => {
    if (enabled && operation.isCurrent()) void query.refetch();
  };
  const error = operation.failure ?? (query.error ? domainPolicyFailure(query.error) : undefined);
  const kind = rulesKind(opened, access.canUse, query);

  return {
    origin,
    opened,
    kind,
    error,
    busy: operation.busy,
    entries: kind === 'ready' ? query.data!.entries : [],
    open: () => {
      if (origin && active) setOpenedScope(scope);
    },
    refresh,
    revoke: async entry => {
      if (!enabled || !origin || kind !== 'ready' || operation.busy) return;
      await operation.run(
        () => revokeDirectRecordingRule(origin, entry.ruleId, entry.policyRevision),
        result => {
          void client.cancelQueries({ queryKey, exact: true });
          client.setQueryData(queryKey, result);
        },
        () => {
          refresh();
        }
      );
    }
  };
}

function rulesKind(
  opened: boolean,
  allowed: boolean,
  query: {
    isFetching: boolean;
    isPending: boolean;
    isError: boolean;
    data: unknown;
  }
): DirectRecordingRulesView['kind'] {
  if (!opened) return 'inactive';
  if (!allowed) return 'permission';
  if (query.isFetching || query.isPending) return 'loading';
  return query.isError || !query.data ? 'error' : 'ready';
}
