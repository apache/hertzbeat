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
import type { WorkflowJSON } from '@flowgram.ai/free-layout-editor';
import { assertionMode, type ReviewAssertion } from './browser-assertion';
import { recordingAuthenticationReady } from './recording-authentication';
import type { EditorContent } from './editor-checkpoint';
import type { RecordingContent, RecordingDraft } from './recording-workspace';

export function recordingReviewCheck(canvas: WorkflowJSON, requested: string) {
  const checks = canvas.nodes.filter(node => node.type === 'naturalCheck');
  return !requested && checks.length === 1 ? checks[0] : checks.find(node => node.id === requested);
}

export function canReviewAssertion(recording: RecordingContent) {
  const auth = recording.authentication;
  return (
    recording.phase === 'review' ||
    (recording.phase === 'idle' &&
      !!auth?.credentialRef &&
      auth.afterStep === recording.steps.length &&
      recordingAuthenticationReady(recording))
  );
}

export function recordingCheckAssertion(draft: RecordingDraft, check: WorkflowJSON['nodes'][number]): ReviewAssertion {
  const { recording } = draft.content;
  if (recording.reviewAssertion && recording.targetNodeId === check.id) return recording.reviewAssertion;
  const data = (check.data ?? {}) as Record<string, unknown>;
  const type = assertionMode(data.assertionMode) ?? 'assertText';
  const target = data[type === 'assert' ? 'prompt' : type];
  const status = data.assertRequestStatus;
  return {
    type,
    target: typeof target === 'string' ? target : '',
    ...(type === 'assertRequest' && typeof status === 'string' && status ? { value: status } : {})
  };
}

export function recordingCheckpointCheck(content: EditorContent | undefined, search: URLSearchParams) {
  if (!content || !search.has('recording')) return;
  const { canvas, nodeId } = content;
  const hint = search.get('check') || nodeId;
  if (canvas.nodes.some(node => node.type === 'naturalCheck' && node.id === hint)) return hint;
  // Historical import checkpoints focused the inserted group instead of its destination.
  if (!nodeId.startsWith('recording-')) return;
  const destination = canvas.edges.find(edge => edge.sourceNodeID === nodeId)?.targetNodeID;
  return recordingReviewCheck(canvas, destination ?? '')?.id;
}
