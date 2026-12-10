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
import { BrowserWorkspaceDrawer } from '../components/browser-workspace-drawer';
import { useBrowserWorkspace } from '../controller/use-browser-workspace';
import { BrowserDomainApprovals } from '@/features/browser-domain-policy';

export function WorkflowBrowserWorkspace({
  runId,
  close,
  readOnly = false
}: {
  runId: string;
  close: () => void;
  readOnly?: boolean;
}) {
  const state = useBrowserWorkspace(runId);
  return (
    <BrowserWorkspaceDrawer
      state={state}
      readOnly={readOnly}
      close={close}
      approvals={
        <BrowserDomainApprovals
          runId={runId}
          scope={state.approvalScope}
          sessionKey={JSON.stringify([state.desktop?.sessionId, state.continuity])}
          active={Boolean(state.approvalScope) && state.scopes.includes(state.approvalScope)}
        />
      }
    />
  );
}
