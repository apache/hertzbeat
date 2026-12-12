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
import { useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import type { EditorCheckpoint } from '../model/editor-checkpoint';
import { inspectionQueryKeys } from '../model/inspection-query-keys';
import { createEditorCheckpointWriter, type EditorCheckpointWrite } from './editor-checkpoint-writer';
import type { TrialCheckpointInput } from './workflow-draft-trial';

export function useDraftTrialRecovery(checkpoint?: EditorCheckpoint) {
  const [search, setSearch] = useSearchParams();
  const client = useQueryClient();
  const restored = search.get('attempt') === checkpoint?.id ? checkpoint : undefined;
  const pending = useRef(restored);
  const [uncertain, setUncertain] = useState(Boolean(restored));
  const creation = useTrialCheckpointCreation(pending, setUncertain);
  const prepared = (value: EditorCheckpoint) => {
    pending.current = value;
    setUncertain(true);
    client.setQueryData(inspectionQueryKeys.editorCheckpoint(value.id), value);
    setSearch(
      current => {
        const next = new URLSearchParams(current);
        next.set('checkpoint', value.id);
        next.set('attempt', value.id);
        return next;
      },
      { replace: true }
    );
  };
  const clear = () => {
    pending.current = undefined;
    setUncertain(false);
    creation.reset();
    setSearch(
      current => {
        const next = new URLSearchParams(current);
        next.delete('attempt');
        return next;
      },
      { replace: true }
    );
  };
  return { pending, uncertain, prepared, clear, createCheckpoint: creation.create, unresolved: creation.unresolved };
}

function trialCheckpointState(): {
  write: ReturnType<typeof createEditorCheckpointWriter>;
  editorSessionId: string | undefined;
  input: EditorCheckpointWrite | undefined;
} {
  return { write: createEditorCheckpointWriter(), editorSessionId: undefined, input: undefined };
}

function useTrialCheckpointCreation(
  pending: { current: EditorCheckpoint | undefined },
  changed: (uncertain: boolean) => void
) {
  const creation = useRef(trialCheckpointState());
  return {
    create: async (input: TrialCheckpointInput) => {
      const state = creation.current;
      state.input ??= structuredClone({ ...input, editorSessionId: (state.editorSessionId ??= crypto.randomUUID()) });
      changed(true);
      try {
        return await state.write(state.input);
      } catch (failure) {
        if (!state.write.unresolved()) state.input = undefined;
        throw failure;
      } finally {
        changed(Boolean(pending.current) || state.input !== undefined);
      }
    },
    unresolved: () => Boolean(pending.current) || creation.current.input !== undefined,
    reset: () => {
      creation.current = trialCheckpointState();
    }
  };
}
