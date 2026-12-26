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

import { readAgentLogFindings, type AgentLogFinding } from '@/shared/investigation/agent-log-findings';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';

import { useSession } from '@/core/auth/session-context';

import { parseAgentTargetContextFromLocation } from '../model/agent-workspace-context';
import { useAgentProviderController } from './use-agent-provider-controller';
import { useAgentWorkspaceController } from './use-agent-workspace-controller';

export function useAgentFindingsEntry() {
  const { session } = useSession();
  const location = useLocation();
  const findings = readAgentLogFindings(location.state, session?.workspaceId, session?.username);
  const key = JSON.stringify([session?.workspaceId, session?.username, findings && location.key]);
  const ordinary = !findings && parseAgentTargetContextFromLocation(location).kind === 'none';
  return { key, findings, ordinary };
}

export function useAgentWorkspacePageController(initialFindings?: AgentLogFinding[]) {
  const { i18n } = useTranslation();
  const location = useLocation();
  const targetContext = parseAgentTargetContextFromLocation(location);
  return useAgentWorkspaceController({
    initialFindings,
    ...(targetContext.kind === 'valid' ? { target: targetContext.target } : {}),
    contextKey: targetContext.key,
    invalidTarget: targetContext.kind === 'invalid',
    language: i18n.resolvedLanguage
  });
}

export function useWorkspaceProviderDialog() {
  const { session } = useSession();
  const [providersOpen, setProvidersOpen] = useState(false);
  const isAdmin = session?.roles.includes('ADMIN') ?? false;
  const providers = useAgentProviderController(isAdmin && providersOpen);
  return {
    providers,
    providersOpen,
    isAdmin,
    openProviders: () => setProvidersOpen(true),
    closeProviders: () => setProvidersOpen(false)
  };
}
