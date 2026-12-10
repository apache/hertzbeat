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
import { useQueryClient } from '@tanstack/react-query';
import { authorizeCredentialTarget, revokeCredentialTarget } from '../api/credential-api';
import { credentialError, credentialKeys } from '../model/credential-contract';
export function useCredentialTargets() {
  const client = useQueryClient();
  const writing = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const mutate = async <T>(action: () => Promise<T>) => {
    if (writing.current) return undefined;
    writing.current = true;
    setBusy(true);
    setError(undefined);
    try {
      const result = await action();
      await client.invalidateQueries({ queryKey: credentialKeys.all() });
      return result;
    } catch (failure) {
      setError(credentialError(failure));
      return undefined;
    } finally {
      writing.current = false;
      setBusy(false);
    }
  };
  return {
    busy,
    error,
    authorize: (reference: string, target: string) => mutate(() => authorizeCredentialTarget(reference, target)),
    revoke: (reference: string, binding: string) => mutate(() => revokeCredentialTarget(reference, binding))
  };
}
