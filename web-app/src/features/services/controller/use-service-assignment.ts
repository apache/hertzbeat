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

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { topologyQueryKeys } from '@/features/topology/queries';
import { useSession } from '@/core/auth/session-context';
import { useCatalogServiceOptions, entityQueryKeys } from '@/features/entity/queries';
import { readAssignment, writeAssignment, type AssignmentMode, type AssignmentScope } from '../api/service-assignment';
import { servicesQueryKeys } from './services-query-keys';
export type { AssignmentScope } from '../api/service-assignment';
export function useAssignmentOwner(scope: AssignmentScope) {
  const { session } = useSession();
  return session?.workspaceId && session.roles.includes('ADMIN')
    ? JSON.stringify([session.workspaceId, session.username, scope])
    : undefined;
}
export function useServiceAssignment(scope: AssignmentScope, owner: string, close: () => void) {
  const client = useQueryClient();
  const [mode, setMode] = useState<AssignmentMode>();
  const [target, setTarget] = useState<number>();
  const decision = useQuery({
    queryKey: servicesQueryKeys.assignment(owner),
    queryFn: ({ signal }) => readAssignment(scope, signal),
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false
  });
  const current = decision.data?.mode;
  const selected = mode ?? (current === 'missing' ? undefined : current);
  const choices = useCatalogServiceOptions(selected === 'assigned');
  const id = selected === 'assigned' ? (target ?? decision.data?.entityId) : null;
  const save = useMutation({
    mutationFn: () =>
      writeAssignment(scope, { mode: selected!, entityId: id ?? null, revision: decision.data?.revision ?? null }),
    onSuccess: () => {
      close();
      void client.invalidateQueries({ queryKey: servicesQueryKeys.all });
      void client.invalidateQueries({ queryKey: topologyQueryKeys.all });
      void client.invalidateQueries({ queryKey: entityQueryKeys.all });
    }
  });
  const changed =
    selected !== undefined && (selected !== current || (id ?? null) !== (decision.data?.entityId ?? null));
  return { id, selected, decision, choices, save, changed, setMode, setTarget };
}
