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
import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { loadCredentialRevision, loadCredentials, revokeCredential, saveCredential } from '../api/credential-api';
import { credentialError, credentialKeys, type Credential, type CredentialWrite } from '../model/credential-contract';

export function useCredentialCatalog() {
  return useQuery({ queryKey: credentialKeys.all(), queryFn: loadCredentials });
}

export function useCredentials(onSaved?: (credential: Credential) => void) {
  const query = useCredentialCatalog();
  const client = useQueryClient();
  const [editor, setEditor] = useState<Credential | null | undefined>();
  const writing = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const edit = (value: Credential | null | undefined) => {
    setError(undefined);
    setEditor(value);
  };
  const save = async (input: CredentialWrite) => {
    if (writing.current) return false;
    writing.current = true;
    setBusy(true);
    setError(undefined);
    try {
      const saved = await saveCredential({ ...input, expectedVersion: editor?.version ?? 0 }, editor?.id);
      setEditor(undefined);
      await client.invalidateQueries({ queryKey: credentialKeys.all() });
      onSaved?.(saved);
      return true;
    } catch (failure) {
      setError(credentialError(failure));
      return false;
    } finally {
      writing.current = false;
      setBusy(false);
    }
  };
  const revoke = async (value: Credential) => {
    if (writing.current) return;
    writing.current = true;
    setBusy(true);
    setError(undefined);
    try {
      await revokeCredential(value.id, value.version);
      await client.invalidateQueries({ queryKey: credentialKeys.all() });
    } catch (failure) {
      setError(credentialError(failure));
    } finally {
      writing.current = false;
      setBusy(false);
    }
  };
  return { query, editor, edit, busy, error, save, revoke };
}

export function useCredentialRevision(reference: string) {
  return useQuery({
    queryKey: credentialKeys.revision(reference),
    queryFn: () => loadCredentialRevision(reference),
    enabled: /^cred:[a-f0-9-]{36}@[1-9][0-9]{0,6}$/.test(reference)
  });
}
