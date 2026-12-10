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
import { useQueryClient } from '@tanstack/react-query';
import { useSession } from '@/core/auth/session-context';
import { buildInspectionRecordingPath } from '@/shared/navigation/app-paths';
import { workspaceOwner } from '../model/workspace-authoring';
import type { RecordingTabView } from '../model/recording-tab';
import { createEditorCheckpointWriter } from './editor-checkpoint-writer';
import { useRecordingReturnSource } from './use-recording-return-source';
import {
  openRecordingTab,
  importReturnedRecording,
  rememberCreation,
  type RecordingTabOptions,
  type RecordingCreateAttempt
} from './recording-tab-operations';

export function useWorkflowRecordingTab(options: RecordingTabOptions): RecordingTabView {
  const { session } = useSession();
  const owner = workspaceOwner(session);
  const client = useQueryClient();
  const latest = useRef(options);
  useLayoutEffect(() => {
    latest.current = options;
  }, [options]);
  const source = useRecordingReturnSource(owner, options.workflowId, options.content);
  const operation = useRecordingTabOperation(latest);
  const writeSource = useRef(createEditorCheckpointWriter());
  const writeImport = useRef<{ returnId: string; write: ReturnType<typeof createEditorCheckpointWriter> } | undefined>(
    undefined
  );
  const attempt = useRef<RecordingCreateAttempt | undefined>(undefined);
  const imported = useRef<{ returnId: string; checkpointId: string } | undefined>(undefined);
  const context = { owner, client, latest, source, writeSource, writeImport, attempt, imported, ...operation };
  return {
    open: runId => openRecordingTab(context, runId),
    adopt: draft => rememberCreation(context, draft),
    pending: operation.pending,
    url: source.candidate ? buildInspectionRecordingPath(source.candidate.id) : '',
    error: operation.error,
    candidate: source.candidate,
    retained: source.retained,
    import: () => operation.run(() => importReturnedRecording(context))
  };
}
function useRecordingTabOperation(latest: { current: RecordingTabOptions }) {
  const [pending, setPending] = useState(false);
  const active = useRef(false);
  const [error, setError] = useState('');
  const run = async (operation: () => Promise<void>) => {
    if (active.current || latest.current.blocked()) return;
    active.current = true;
    setPending(true);
    setError('');
    try {
      await operation();
    } catch (failure) {
      setError(
        failure instanceof Error && failure.message.startsWith('inspection.')
          ? failure.message
          : 'inspection.recorder.saveFailed'
      );
    } finally {
      active.current = false;
      setPending(false);
    }
  };
  return { pending, error, active, run };
}
