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
import { useSession } from '@/core/auth/session-context';
import type { SupportedLocale } from '@/core/i18n/locale';
import {
  authorizeCredentialTarget,
  saveCredential,
  useCredentialCatalog,
  type Credential
} from '@/features/credentials';
import { workspaceOwner } from '../model/workspace-authoring';
import type { RecordingWorkspaceView } from '../model/recording-workspace';
import { recordingCredentialError } from '../model/recording-credential-dialog';
import {
  configurePracticeAccount,
  practiceBinding,
  practiceOnlyAccount,
  practiceSiteLabels,
  sampleLogin,
  type PracticeAccountReceipt
} from './practice-account';

export type PracticeAccountFields = { name: string; username: string; password: string };

export function usePracticeAccount(state: RecordingWorkspaceView, locale: SupportedLocale, enabled: boolean) {
  const catalog = useCredentialCatalog();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const items = catalog.data?.items ?? [];
  const selection = usePracticeSelection(state, items);
  const { partial, selected, creating, remember } = selection;
  const canSave = enabled && catalog.data?.encryptionReady === true && !catalog.isError;
  const context = usePracticeContext(state, canSave, items);
  const submit = async (fields?: PracticeAccountFields) => {
    if (writing.current || !canSave) return;
    if (!partial && !selected && !(creating && validSample(fields))) return;
    const attempt = context.current;
    const check = () => {
      if (!attempt || context.current?.epoch !== attempt.epoch || !context.current.bind)
        throw new Error('inspection.recorder.fill.STALE');
    };
    writing.current = true;
    setBusy(true);
    setError('');
    try {
      const labels = await practiceSiteLabels(locale);
      await configurePracticeAccount({
        receipt: consentReceipt(partial, selected, context.current?.items ?? []),
        labels,
        check,
        remember,
        create: () =>
          saveCredential({ kind: 'WEB_LOGIN', expectedVersion: 0, name: fields!.name.trim(), ...sampleLogin }),
        grant: authorizeCredentialTarget,
        bind: input => context.current!.bind!(input)
      });
      selection.finish();
    } catch (failure) {
      setError(recordingCredentialError(failure));
    } finally {
      writing.current = false;
      setBusy(false);
      void catalog.refetch();
    }
  };
  const choose = (value: string) => {
    if (writing.current) return;
    setError('');
    selection.choose(value);
  };
  return { ...selection, catalog, choose, submit, busy, error };
}

function validSample(fields: PracticeAccountFields | undefined) {
  return (
    fields && fields.username === sampleLogin.username && fields.password === sampleLogin.password && fields.name.trim()
  );
}
function usePracticeSelection(state: RecordingWorkspaceView, items: Credential[]) {
  const { session } = useSession();
  const key = [
    'inspection-practice-account',
    workspaceOwner(session),
    state.draft.id,
    state.draft.content.recording.runId
  ].join(':');
  const [stored, setStored] = useState(() => readReference(key));
  const [receipt, setReceipt] = useState<PracticeAccountReceipt>();
  const [selection, select] = useState('');
  const saved = items.find(item => item.reference === stored);
  const partial: PracticeAccountReceipt | undefined = receipt ?? (saved && { account: saved });
  const options = items.filter(item => practiceBinding(item) !== undefined);
  const selected = options.find(item => item.reference === selection);
  const creating = !partial && (selection === 'new' || !options.length);
  const choose = (value: string) => {
    select(value);
    setReceipt(undefined);
    setStored('');
    rememberReference(key, '');
  };
  const remember = (value: PracticeAccountReceipt) => {
    setReceipt(value);
    setStored(value.account.reference);
    rememberReference(key, value.account.reference);
  };

  return {
    partial,
    selected,
    selection,
    choose,
    creating,
    options,
    remember,
    finish: () => rememberReference(key, '')
  };
}

function consentReceipt(
  partial: PracticeAccountReceipt | undefined,
  selected: Credential | undefined,
  items: Credential[]
) {
  const previous = partial?.account ?? selected;
  if (!previous) return;
  const current = items.find(item => item.id === previous.id) ?? previous;
  verifyPracticeRevision(current, previous, partial?.binding);
  const binding = practiceBinding(current) ?? partial?.binding;
  if (!partial && binding === undefined) throw new Error('CREDENTIAL_TARGET_MISMATCH');
  return binding === undefined ? { account: current } : { account: current, binding };
}

function verifyPracticeRevision(current: Credential, previous: Credential, binding?: string) {
  const revoked = binding && current.bindings?.some(grant => grant.reference === binding && grant.revoked);
  if (current.reference !== previous.reference || !practiceOnlyAccount(current) || revoked)
    throw new Error('CREDENTIAL_TARGET_MISMATCH');
}
function usePracticeContext(state: RecordingWorkspaceView, enabled: boolean, items: Credential[]) {
  const page = state.browser.page;
  const frame = page?.status === 'live' ? page.frame : undefined;
  const scope = JSON.stringify([
    state.draft.id,
    state.draft.content.recording.runId,
    state.domainApprovalClientId,
    state.browser.continuity,
    frame?.id,
    frame?.leaseId
  ]);
  const epoch = useRef(0);
  const current = useRef<{ epoch: number; bind: RecordingWorkspaceView['saveCredential']; items: Credential[] }>();
  useLayoutEffect(() => {
    ++epoch.current;
    return () => {
      current.current = undefined;
    };
  }, [enabled, scope]);
  useLayoutEffect(() => {
    current.current = enabled ? { epoch: epoch.current, bind: state.saveCredential, items } : undefined;
  });
  return current;
}

function readReference(key: string) {
  try {
    return sessionStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
}
function rememberReference(key: string, value: string) {
  try {
    if (value) sessionStorage.setItem(key, value);
    else sessionStorage.removeItem(key);
  } catch {
    /* The confirmed receipt remains available in this workbench. */
  }
}
