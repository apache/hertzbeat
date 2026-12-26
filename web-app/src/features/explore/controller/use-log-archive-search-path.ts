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

import { useSession } from '@/core/auth/session-context';
import { archiveSearchPath } from '@/shared/settings/settings-routes';
import type { useExplorePageController } from './use-explore-page-controller';

export function useLogArchiveSearchPath({
  query,
  time
}: Pick<ReturnType<typeof useExplorePageController>, 'query' | 'time'>) {
  const { session } = useSession();
  if (query.source === 'self' || !session?.roles.includes('ADMIN')) return undefined;
  const from = query.start ?? time?.window?.from;
  const to = query.end ?? time?.window?.to;
  return archiveSearchPath(from != null && to != null ? { start: String(from), end: String(to) } : {});
}
