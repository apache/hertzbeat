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
import { useEffect, useRef, useState } from 'react';
import {
  credentialBindingFor,
  matchingCredentialOrigin,
  useCredentials,
  useCredentialTargets,
  type Credential
} from '@/features/credentials';
import type { RecordingCredentialInput } from '../model/recording-authentication';
import {
  recordingCredentialError,
  type RecordingCredentialDialogView,
  type RecordingCredentialFields
} from '../model/recording-credential-dialog';

export function useRecordingCredentialDialog(
  target: string,
  save: (input: RecordingCredentialInput) => Promise<void>,
  busy: boolean
): RecordingCredentialDialogView {
  const submission = useAssociationSubmit(save);
  const selection = useCredentialSelection(target, submission.reset);
  const { credentials, targets, selected, binding } = selection;
  const disabled = busy || submission.submitting || credentials.busy || targets.busy;
  const submit = async (fields: RecordingCredentialFields) => {
    if (disabled || binding === undefined || !selected || selection.unavailable) return;
    await submission.submit({
      ...loginFields(fields),
      credentialRef: selected.reference,
      credentialBindingRef: binding
    });
  };
  return {
    ...selection,
    ...submission,
    submit,
    disabled,
    saveDisabled: disabled || binding === undefined || selection.unavailable,
    requestError:
      selection.requestErrorVisible && targets.error ? `credentials.errors.${targets.error}` : selection.catalogError
  };
}
function useCredentialSelection(target: string, resetSubmission: () => void) {
  const [requestErrorVisible, setRequestErrorVisible] = useState(false);
  const [reference, setReference] = useState('');
  const [created, setCreated] = useState<Credential>();
  const [authorized, setAuthorized] = useState<{ reference: string; binding: string }>();
  const current = useRef('');
  const select = (value: string) => {
    resetSubmission();
    setRequestErrorVisible(false);
    current.current = value;
    setReference(value);
  };
  const mounted = useMounted();
  const credentials = useCredentials(value => {
    if (mounted.current) {
      setCreated(value);
      select(value.reference);
    }
  });
  const mutations = useCredentialTargets();
  const items = credentials.query.data?.items ?? [];
  const options = created && !items.some(item => item.reference === created.reference) ? [...items, created] : items;
  const selected = options.find(item => item.reference === reference);
  const confirmed = confirmedBinding(selected, authorized);
  const binding = selected ? (credentialBindingFor(selected, target) ?? confirmed) : undefined;
  const authorize = async (ref: string, destination: string) => {
    setRequestErrorVisible(true);
    const grant = await mutations.authorize(ref, destination);
    if (
      grant &&
      mounted.current &&
      current.current === ref &&
      destination === target &&
      !grant.revoked &&
      matchingCredentialOrigin(grant.targetOrigin, target)
    )
      setAuthorized({ reference: ref, binding: grant.reference });
    return grant;
  };
  return {
    credentials,
    targets: { ...mutations, authorize },
    options,
    selected,
    binding,
    reference,
    select,
    requestErrorVisible,
    unavailable: credentials.query.isError && confirmed === undefined,
    catalogError: credentials.query.isError ? recordingCredentialError(credentials.query.error) : undefined
  };
}
function useAssociationSubmit(save: (input: RecordingCredentialInput) => Promise<void>) {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string>();
  const writing = useRef(false);
  const generation = useRef(0);
  const reset = () => {
    generation.current++;
    setError(undefined);
  };
  const mounted = useMounted();
  const submit = async (input: RecordingCredentialInput) => {
    if (writing.current) return;
    writing.current = true;
    const attempt = ++generation.current;
    setSubmitting(true);
    setError(undefined);
    try {
      await save(input);
    } catch (failure) {
      if (mounted.current && generation.current === attempt) setError(recordingCredentialError(failure));
    } finally {
      writing.current = false;
      if (mounted.current) setSubmitting(false);
    }
  };
  return { submitting, error, submit, reset };
}
function useMounted() {
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return mounted;
}
function confirmedBinding(
  selected: Credential | undefined,
  authorized: { reference: string; binding: string } | undefined
) {
  if (!selected || selected.revoked || !authorized || authorized.reference !== selected.reference) return undefined;
  return selected.bindings?.some(item => item.reference === authorized.binding && item.revoked)
    ? undefined
    : authorized.binding;
}
function loginFields(fields: RecordingCredentialFields): RecordingCredentialFields {
  return {
    readyText: fields.readyText,
    loginMode: fields.loginMode,
    ...(fields.loginMode === 'manual'
      ? { usernameLabel: fields.usernameLabel, passwordLabel: fields.passwordLabel, submitLabel: fields.submitLabel }
      : {})
  };
}
