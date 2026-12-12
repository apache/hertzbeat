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
import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { loadSharedVariables, saveSharedVariable } from '../api/shared-variable-api';
import { sharedVariableKey, type SharedVariable, type VariableWrite } from '../model/shared-variable';
export const useSharedVariableCatalog = () => useQuery({ queryKey: sharedVariableKey, queryFn: loadSharedVariables });

export function useSharedVariables() {
  const query = useSharedVariableCatalog();
  const client = useQueryClient();
  const [editor, edit] = useState<SharedVariable | null | undefined>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const writing = useRef(false);
  const save = async (write: VariableWrite) => {
    if (writing.current) return;
    writing.current = true;
    setBusy(true);
    setError(undefined);
    try {
      await saveSharedVariable(write, editor?.id);
      edit(undefined);
      await client.invalidateQueries({ queryKey: sharedVariableKey });
    } catch (failure) {
      setError(failure instanceof Error && /^[A-Z_]+$/.test(failure.message) ? failure.message : 'REQUEST_FAILED');
    } finally {
      writing.current = false;
      setBusy(false);
    }
  };
  const open = (value: SharedVariable | null | undefined) => {
    setError(undefined);
    edit(value);
  };
  const reloadEditor = async () => {
    if (!editor || writing.current) return;
    const { data, isSuccess } = await query.refetch();
    if (isSuccess) open(data.find(item => item.id === editor.id));
  };
  return { query, editor, open, busy, error, save, reloadEditor };
}
