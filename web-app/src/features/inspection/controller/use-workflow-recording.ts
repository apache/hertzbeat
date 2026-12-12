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
import { undoAuthoring, type AuthoringDraft, type AuthoringTransaction } from '../model/authoring';
import {
  insertRecording,
  recordingDestinationTargets,
  type RecordedStep,
  type RecordingDestination
} from '../model/browser-recording';
import { recordingCanvasOrigin } from '../model/recording-replay-support';
import { workflowDraftSignature } from '../model/workflow-draft-signature';
export function useWorkflowRecording(options: {
  snapshot: () => AuthoringDraft;
  replace: (draft: AuthoringDraft, checkId?: string) => void;
  version: number;
  blocked: () => boolean;
}) {
  const base = useRef<{ draft: AuthoringDraft; version: number } | undefined>(undefined);
  const [transaction, setTransaction] = useState<AuthoringTransaction>();
  const [error, setError] = useState('');
  const [initialOrigin, setInitialOrigin] = useState<string>();
  const [targets, setTargets] = useState<RecordingDestination['targets']>([]);
  const begin = () => {
    if (options.blocked()) throw new Error('inspection.authoring.conflict');
    const draft = structuredClone(options.snapshot());
    base.current = { draft, version: options.version };
    setTargets(recordingDestinationTargets(draft.canvas));
    setInitialOrigin(recordingCanvasOrigin(draft.canvas));
  };
  const insert = (steps: RecordedStep[], target: string) => {
    if (!base.current || options.blocked() || options.version !== base.current.version)
      throw new Error('inspection.authoring.conflict');
    const next = insertRecording(
      options.snapshot(),
      base.current.draft,
      steps,
      target,
      `recording-${crypto.randomUUID()}`
    );
    options.replace(next.after);
    setTransaction(next);
    base.current = undefined;
    setError('');
  };
  const undo = () => {
    if (!transaction || options.blocked()) return;
    try {
      options.replace(undoAuthoring(options.snapshot(), transaction));
      setTransaction(undefined);
      setError('');
    } catch {
      setError('inspection.authoring.undoConflict');
    }
  };
  const accept = (next: AuthoringTransaction, version: number, checkId: string) => {
    const current = options.snapshot();
    if (
      options.blocked() ||
      options.version !== version ||
      workflowDraftSignature(current.name, current.canvas) !==
        workflowDraftSignature(next.before.name, next.before.canvas)
    )
      throw new Error('inspection.authoring.conflict');
    options.replace(next.after, checkId);
    setTransaction(next);
    setError('');
  };
  return { begin, targets, initialOrigin, insert, accept, undo, canUndo: Boolean(transaction), error };
}
