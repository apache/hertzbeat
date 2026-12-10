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
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { loadRecording } from '../api/recording-workspace-api';
import { inspectionQueryKeys as keys } from '../model/inspection-query-keys';
import { hasRecordingImport, recordingSourceKey, type RecordingDraft } from '../model/recording-workspace';
import type { EditorContent } from '../model/editor-checkpoint';
import { workspaceContextValid } from '../model/workspace-authoring';
import { readRecordingSources, rememberRecordingSource } from './recording-source-history';

export function useRecordingReturnSource(owner: string, workflowId: string | undefined, content: () => EditorContent) {
  const [search] = useSearchParams();
  const storageKey = recordingSourceKey(owner, workflowId);
  const checkpoint = search.get('checkpoint');
  const [opened, setOpened] = useState<{ id: string; checkpoint?: string | null }>(() => ({ id: read(storageKey) }));
  const [retained, setRetained] = useState(() => readRecordingSources(storageKey));
  // The last-opened hint is shared by all of this owner's unsaved editors.
  const selected = search.get('recording') ?? (opened.checkpoint === checkpoint ? opened.id : null);
  const requested = selected ?? opened.id;
  const id = requested !== 'new' && workspaceContextValid(requested) ? requested : '';
  const query = useQuery({
    queryKey: keys.recording(owner, id),
    queryFn: () => loadRecording(id),
    enabled: Boolean(id),
    retry: false,
    refetchOnMount: 'always',
    refetchInterval: query =>
      ['returned', 'imported'].includes(query.state.data?.content.recording.phase ?? '') ? false : 2000
  });
  const { refetch } = query;
  useEffect(() => {
    const refresh = () => {
      if (id) void refetch();
    };
    const storage = (event: StorageEvent) => {
      if (event.key === 'inspection-recording-return') refresh();
    };
    window.addEventListener('focus', refresh);
    window.addEventListener('storage', storage);
    return () => {
      window.removeEventListener('focus', refresh);
      window.removeEventListener('storage', storage);
    };
  }, [id, refetch]);
  const draft = query.data?.workflowId === (workflowId ?? null) ? query.data : undefined;
  return {
    candidate: selected || !checkpoint || matchesCheckpoint(draft, checkpoint, content) ? draft : undefined,
    retained,
    remember: (value: string, runId: string) => {
      setRetained(rememberRecordingSource(storageKey, value, runId));
      setOpened({ id: value, checkpoint });
    }
  };
}

function matchesCheckpoint(draft: RecordingDraft | undefined, checkpoint: string, content: () => EditorContent) {
  if (!draft) return false;
  const recording = draft.content.recording;
  if (recording.sourceCheckpointId === checkpoint) return true;
  // A trial gets a new checkpoint ID but keeps the nodes from the acknowledged import.
  return (
    recording.phase === 'imported' &&
    (recording.importedCheckpointId === checkpoint || hasRecordingImport(recording, content().canvas))
  );
}

function read(key: string) {
  try {
    return localStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
}
