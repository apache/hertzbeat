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
import { useLayoutEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCredentialCatalog } from './use-credentials';
import {
  createBrowserSession,
  cancelBrowserSession,
  forgetBrowserOperator,
  loadBrowserSessions,
  revokeBrowserSession,
  openBrowserSession
} from '../api/browser-session-api';
import { browserSessionKeys, type BrowserSessionWrite } from '../model/browser-session-contract';
import { credentialError } from '../model/credential-contract';

export function useBrowserSessionCatalog() {
  return useQuery({ queryKey: browserSessionKeys.all(), queryFn: loadBrowserSessions, refetchOnWindowFocus: true });
}

export function useBrowserSessions() {
  const query = useBrowserSessionCatalog();
  const credentials = useCredentialCatalog();
  const client = useQueryClient();
  const [editing, setEditing] = useState(false);
  const { perform, close, ...launcher } = useSessionActions();
  const refresh = () => client.invalidateQueries({ queryKey: browserSessionKeys.all() });
  const save = (value: BrowserSessionWrite) =>
    perform(async () => {
      await createBrowserSession(value);
      setEditing(false);
      await refresh();
    });
  const revoke = (id: string) =>
    perform(async () => {
      await revokeBrowserSession(id);
      await refresh();
    });
  return {
    ...launcher,
    credentials,
    query,
    editing,
    setEditing,
    save,
    revoke,
    close: () => {
      close();
      void refresh();
    }
  };
}

export function useBrowserSessionLauncher(sessionId: string) {
  const { operator, busy, error, open, close } = useSessionActions();
  return { operator, busy, error, open: () => open(sessionId), close };
}

type Owner = { pending: boolean; operatorId?: string };

function abandonOperator(id: string) {
  forgetBrowserOperator(id);
  void cancelBrowserSession(id).catch(() => {});
}

function useSessionActions() {
  const owner = useRef<Owner>();
  const [operator, setOperator] = useState<Awaited<ReturnType<typeof openBrowserSession>>>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  useLayoutEffect(() => {
    const current: Owner = { pending: false };
    owner.current = current;
    return () => {
      owner.current = undefined;
      if (current.operatorId) abandonOperator(current.operatorId);
    };
  }, []);
  const perform = async (action: (current: Owner) => Promise<void>) => {
    const current = owner.current;
    if (!current || current.pending) return;
    current.pending = true;
    setBusy(true);
    setError(undefined);
    try {
      await action(current);
    } catch (failure) {
      if (owner.current === current) setError(credentialError(failure));
    } finally {
      current.pending = false;
      if (owner.current === current) setBusy(false);
    }
  };
  const open = (id: string) =>
    perform(async current => {
      if (current.operatorId) return;
      const opened = await openBrowserSession(id);
      if (owner.current !== current) {
        abandonOperator(opened.id);
        return;
      }
      current.operatorId = opened.id;
      setOperator(opened);
    });
  const close = () => {
    if (owner.current?.operatorId) {
      forgetBrowserOperator(owner.current.operatorId);
      delete owner.current.operatorId;
    }
    setOperator(undefined);
  };
  return { operator, busy, error, perform, open, close };
}
