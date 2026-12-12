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
import { useEffect, useState } from 'react';
import { ApiMessageError } from '@/core/http/api-message';
import { loadBrowserWorkspaces } from '../api/browser-workspace-api';
import type { WorkspaceSession } from './use-browser-workspace-command';

type ScopeList = { scopes: string[]; scope: string; firstScope: string | null | undefined };

// Wait for the first live scope. Once it disappears or becomes ambiguous, require a user choice.
function firstApprovalScope(previous: ScopeList['firstScope'], scopes: string[]) {
  if (previous === undefined && scopes.length === 0) return undefined;
  const only = scopes.length === 1 ? scopes[0] : null;
  return previous === undefined || previous === only ? only : null;
}

export function useWorkspaceScopes(
  runId: string,
  { ownedRef, revisionRef }: WorkspaceSession,
  failure: (value: unknown) => void,
  { load = loadBrowserWorkspaces, initialScope }: { load?: typeof loadBrowserWorkspaces; initialScope?: string }
) {
  const recording = initialScope !== undefined;
  const [list, setList] = useState<ScopeList>({
    scopes: [],
    scope: initialScope ?? '',
    firstScope: recording ? null : undefined
  });
  useEffect(() => {
    let mounted = true;
    let issued = 0;
    let applied = 0;
    const refresh = async () => {
      const request = ++issued;
      const revision = revisionRef.current;
      const current = () => mounted && revision === revisionRef.current && request > applied;
      try {
        const scopes = await load(runId);
        if (!current()) return;
        applied = request;
        setList(previous => ({
          scopes,
          scope: recording || scopes.includes(previous.scope) ? previous.scope : '',
          firstScope: firstApprovalScope(previous.firstScope, scopes)
        }));
        if (ownedRef.current && !scopes.includes(ownedRef.current)) {
          ownedRef.current = '';
          failure(new ApiMessageError('WORKSPACE_CLOSED'));
        }
      } catch (error) {
        if (!current()) return;
        applied = request;
        if (!recording)
          setList(previous => ({ ...previous, scopes: [], firstScope: firstApprovalScope(previous.firstScope, []) }));
        failure(error);
      }
    };
    const first = setTimeout(() => void refresh(), 0);
    const timer = setInterval(() => void refresh(), 2000);
    return () => {
      mounted = false;
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [runId, failure, ownedRef, revisionRef, load, recording]);
  return {
    scopes: list.scopes,
    scope: list.scope,
    approvalScope: list.scope || list.firstScope || '',
    setScope: (scope: string) => setList(previous => ({ ...previous, scope, firstScope: null }))
  };
}
