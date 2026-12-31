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

import { useSession } from '@/core/auth/session-context';
import type { ExploreLogPreferenceScope } from '../model/explore-log-display-preferences';

export function useLogPreferenceScope(): ExploreLogPreferenceScope | undefined {
  const { session } = useSession();
  return session?.authenticated && session.username && session.workspaceId
    ? { workspaceId: session.workspaceId, username: session.username }
    : undefined;
}

export function useLogAdministratorIdentity() {
  const { session } = useSession();
  return session?.authenticated && session.roles.includes('ADMIN')
    ? JSON.stringify([session.username, session.workspaceId, session.roles])
    : undefined;
}
