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

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { ApiMessageError } from '@/core/http/api-message';
import { useSession } from '@/core/auth/session-context';
import { topologyQueryKeys } from '@/features/topology/queries';
import { loadDependencyDecisions, saveDependencyDecision } from '../api/service-dependency-api';
import type { DependencyScope, DependencyChange } from '../model/service-dependency';
import { entityCapabilities } from '../model/entity-capability-model';
import { entityQueryKeys } from './entity-query-keys';

export function useDependencyOperator() {
  const { session } = useSession();
  return session?.workspaceId && entityCapabilities(session.roles).canWrite
    ? JSON.stringify([session.workspaceId, session.username])
    : undefined;
}

export function useServiceDependencyDecisions(scope: DependencyScope, operator: string, done: () => void) {
  const client = useQueryClient();
  const [requiresReview, setRequiresReview] = useState(false);
  const queryKey = entityQueryKeys.dependencyDecisions(operator, scope);
  const read = useQuery({
    queryKey,
    queryFn: ({ signal }) => loadDependencyDecisions(scope, signal),
    retry: false,
    gcTime: 0
  });
  const write = useMutation({
    mutationFn: (change: DependencyChange) => saveDependencyDecision(scope, change),
    onSuccess: () => {
      setRequiresReview(false);
      void client.invalidateQueries({ queryKey });
      void client.invalidateQueries({ queryKey: topologyQueryKeys.all });
      done();
    },
    onError: error => {
      if (error instanceof ApiMessageError && error.status === 409) {
        setRequiresReview(true);
        void read.refetch();
      }
    }
  });
  return { read, write, requiresReview };
}
