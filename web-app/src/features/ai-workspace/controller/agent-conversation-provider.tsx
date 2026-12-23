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

import { lazy, Suspense, useReducer, useState, type ReactNode } from 'react';
import { useSession } from '@/core/auth/session-context';
import type { AgentWorkspaceViewModel } from '../model/agent-workspace-view-model';
import { AgentConversationContext } from './agent-conversation-context';

const ConversationHost = lazy(() => import('./agent-conversation-host'));

export function AgentConversationProvider({ children }: { children: ReactNode }) {
  const { session } = useSession();
  const owner = JSON.stringify([session?.workspaceId, session?.username, session?.roles]);
  return <OwnedConversation key={owner}>{children}</OwnedConversation>;
}

function OwnedConversation({ children }: { children: ReactNode }) {
  const [opened, open] = useReducer(() => true, false);
  const [workspace, publish] = useState<AgentWorkspaceViewModel>();
  return (
    <AgentConversationContext.Provider value={{ open, workspace }}>
      {children}
      {opened && (
        <Suspense fallback={null}>
          <ConversationHost publish={publish} />
        </Suspense>
      )}
    </AgentConversationContext.Provider>
  );
}
