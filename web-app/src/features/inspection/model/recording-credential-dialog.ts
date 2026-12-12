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
import type { Credential, CredentialWrite } from '@/features/credentials';
import type { RecordingCredentialInput } from './recording-authentication';
export type RecordingCredentialDialogProps = {
  open: boolean;
  inline?: boolean;
  canLink?: boolean;
  close: () => void;
  target: string;
  busy: boolean;
  error?: string | undefined;
  save: (input: RecordingCredentialInput) => Promise<void>;
};
export type RecordingCredentialFields = Pick<
  RecordingCredentialInput,
  'readyText' | 'loginMode' | 'usernameLabel' | 'passwordLabel' | 'submitLabel'
>;
export type RecordingCredentialDialogView = {
  credentials: {
    query: { data?: { encryptionReady: boolean } | undefined; isPending: boolean; isError: boolean };
    editor: Credential | null | undefined;
    busy: boolean;
    error: string | undefined;
    edit: (value: Credential | null | undefined) => void;
    save: (input: CredentialWrite) => Promise<boolean>;
  };
  targets: { busy: boolean; authorize: (reference: string, target: string) => Promise<unknown> };
  options: Credential[];
  selected: Credential | undefined;
  reference: string;
  binding: string | undefined;
  select: (reference: string) => void;
  submit: (input: RecordingCredentialFields) => Promise<void>;
  disabled: boolean;
  submitting: boolean;
  reset: () => void;
  saveDisabled: boolean;
  error: string | undefined;
  requestError: string | undefined;
};

export function accountPickerTip(state: RecordingCredentialDialogView, canCreate: boolean, needsGrant: boolean) {
  if (needsGrant) return 'authorize';
  if (!state.options.some(item => !item.revoked)) return canCreate ? 'create' : undefined;
  if (!state.selected || state.selected.revoked) return 'account';
}

export function credentialFormReady(state: RecordingCredentialDialogView) {
  return (
    !state.disabled &&
    !state.error &&
    !state.requestError &&
    !state.credentials.query.isPending &&
    state.credentials.editor === undefined
  );
}

export function recordingCredentialError(failure: unknown) {
  const message = failure instanceof Error ? failure.message : '';
  if (message.startsWith('inspection.') || message.startsWith('credentials.errors.')) return message;
  if (/^(CREDENTIAL_|INVALID_CREDENTIAL)/.test(message)) return `credentials.errors.${message}`;
  return 'credentials.errors.REQUEST_FAILED';
}
