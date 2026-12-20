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

import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useSession } from '@/core/auth/session-context';
import { referenceTable, referenceTablePage } from '../api/metric-reference-tables';
import { exploreQueryKeys } from './explore-query-keys';

export function useMetricReferenceAccess() {
  const { session } = useSession();
  const owner = JSON.stringify([session?.workspaceId, session?.username, session?.roles]);
  const enabled = Boolean(session?.authenticated && session.workspaceId);
  return { owner, enabled, admin: enabled && Boolean(session?.roles.includes('ADMIN')) };
}

export function useReferenceTableCatalog(
  name: string,
  { owner, enabled }: Pick<ReturnType<typeof useMetricReferenceAccess>, 'owner' | 'enabled'>
) {
  const list = useInfiniteQuery({
    queryKey: exploreQueryKeys.referenceTables(owner),
    queryFn: ({ pageParam, signal }) => referenceTablePage(pageParam, signal),
    getNextPageParam: page => page.next,
    initialPageParam: '',
    enabled,
    retry: false
  });
  const selected = useQuery({
    queryKey: exploreQueryKeys.referenceTable(owner, name),
    queryFn: ({ signal }) => referenceTable(name, signal),
    enabled: enabled && Boolean(name),
    staleTime: 0,
    retry: false
  });
  return { list, selected };
}
