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

import { App } from 'antd';
import { lazy, Suspense, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { agentMessageTooLarge } from '@/shared/investigation/agent-input-limits';
import { messageWithLogFindings } from '@/shared/investigation/agent-log-findings';
import { applicationRoutePaths } from '@/shared/navigation/app-paths';
import type { useExplorePageController } from '../controller/use-explore-page-controller';
import { findingError, usePersonalLogFindings } from '../controller/use-log-findings';
import { LogFindingActions } from '../components/log-finding-actions-context';
import { useLogFindingShortcut } from '../components/use-log-finding-shortcut';
import { useLogPreferenceScope } from '../controller/use-log-preference-scope';
import { captureLogFinding, type CapturedFinding, type FindingSnapshot } from '../model/log-finding';
const LogFindingPanel = lazy(async () => ({ default: (await import('./log-finding-panel')).LogFindingPanel }));

type Props = {
  controller: ReturnType<typeof useExplorePageController>;
  blocked: boolean;
  children: ReactNode;
};

export function LogFindingsWorkspace(props: Props) {
  const actor = useLogPreferenceScope();
  if (!actor) return props.children;
  return (
    <PersonalWorkspace
      key={JSON.stringify([actor.workspaceId, actor.username])}
      {...props}
      workspace={actor.workspaceId}
      reader={actor.username}
    />
  );
}

function PersonalWorkspace({
  controller,
  blocked,
  children,
  workspace,
  reader
}: Props & { workspace: string; reader: string }) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(0);
  const store = usePersonalLogFindings(workspace, reader, page, open);
  const ask = useAskAboutFindings(workspace, reader);
  const capture = (cell: CapturedFinding) => {
    if (new TextEncoder().encode('snapshot' in cell ? cell.snapshot : JSON.stringify(cell)).length > 65533) {
      void message.error(t('exploreFinding.tooLarge'));
      return;
    }
    store.save.mutate(
      { key: crypto.randomUUID(), revision: null, cell },
      {
        onSuccess: () => {
          setPage(0);
          void message.success(t('exploreFinding.saved'));
        },
        onError: error => void message.error(t(findingError(error)))
      }
    );
  };
  const queryCell = !blocked ? appliedFinding(controller, t('explore.signals.logs')) : undefined;
  const capturePage = queryCell && !store.save.isPending ? () => capture(queryCell) : undefined;
  useLogFindingShortcut(capturePage);
  return (
    <LogFindingActions.Provider
      value={{ capture, pending: store.save.isPending, open: () => setOpen(true), queryCell }}
    >
      {children}
      {open && (
        <Suspense fallback={<span role="status">{t('common.loading')}</span>}>
          <LogFindingPanel {...{ store, page, setPage, capturePage }} close={() => setOpen(false)} ask={ask} />
        </Suspense>
      )}
    </LogFindingActions.Provider>
  );
}

function appliedFinding(controller: Props['controller'], fallback: string) {
  const { query } = controller;
  if (query.signal !== 'logs' || query.live || query.logRecordUid) return undefined;
  return captureLogFinding(
    query,
    appliedLogWindow(controller),
    query.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
    query.query || query.serviceName || fallback
  );
}

function useAskAboutFindings(workspace: string, reader: string) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const navigate = useNavigate();
  return (items: FindingSnapshot[]) => {
    if (agentMessageTooLarge(messageWithLogFindings('', items))) {
      void message.error(t('exploreFinding.aiLimit'));
      return;
    }
    void navigate(applicationRoutePaths.aiWorkspace, { state: { logFindings: { workspace, reader, items } } });
  };
}

function appliedLogWindow({ transactions, result }: Props['controller']) {
  if (transactions?.active) return transactions.data ? transactions.window : undefined;
  if ((result.kind === 'ready' || result.kind === 'empty') && result.signal === 'logs') return result.window;
  return undefined;
}
