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
import { inspectionRoutePaths } from '@/shared/navigation/app-paths';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { inspectionQueryKeys } from '../model/inspection-query-keys';
import type { EditorWriteResult } from './workflow-editor-write';

export function useWorkflowWriteNavigation(
  existing: boolean,
  setOwner: (id: string) => void,
  setRun: (id: string, trialSearch?: URLSearchParams) => void,
  canvasOpen = false
) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const [, setSearch] = useSearchParams();
  const mode = canvasOpen ? ({ mode: 'canvas' } as const) : undefined;
  return async (written: EditorWriteResult) => {
    if (written.checkpoint && written.trialOwner && written.runId) {
      client.setQueryData(inspectionQueryKeys.editorCheckpoint(written.checkpoint.id), written.checkpoint);
      const trialSearch = { ...mode, checkpoint: written.checkpoint.id, trial: written.trialOwner, run: written.runId };
      setOwner(written.trialOwner);
      setRun(written.runId, new URLSearchParams(trialSearch));
      setSearch(trialSearch, { replace: true });
      return;
    }
    if (written.runId) {
      setRun(written.runId);
      setSearch({ ...mode, run: written.runId }, { replace: true });
    }
    if (!existing && written.saved) {
      const params = new URLSearchParams(mode);
      if (written.runId) params.set('run', written.runId);
      const base = inspectionRoutePaths.edit.replace(':inspectionId', encodeURIComponent(written.saved.id));
      const search = params.toString();
      await navigate(`${base}${search ? '?' + search : ''}`, {
        replace: true,
        ...(written.sourceRecordingId ? { state: { authorizationSourceRecordingId: written.sourceRecordingId } } : {})
      });
    }
  };
}
