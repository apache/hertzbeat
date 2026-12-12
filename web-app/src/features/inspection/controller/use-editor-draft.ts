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
import { recordingCheckpointCheck } from '../model/recording-review-assertion';
import { linearSteps } from '../flowgram/linear-workflow';
import { useRef, useState } from 'react';
import type { WorkflowJSON } from '@flowgram.ai/free-layout-editor';
import { useWorkflowAuthoring } from './use-workflow-authoring';
import {
  readCheckpoint,
  type EditorCheckpoint,
  type EditorContent,
  type EditorViewport
} from '../model/editor-checkpoint';
import type { WorkflowDraft } from '../model/workflow-contract';
import { readGraphEditor } from '../flowgram/graph-definition';
import { createDefaultPlanWorkflow, mergeWorkflow, normalizeEditableWorkflow } from '../flowgram/workflow';

function useCanvasPresentation(
  restored: EditorContent | undefined,
  search: URLSearchParams,
  name: string,
  workflow: WorkflowJSON
) {
  const [checkId] = useState(() => recordingCheckpointCheck(restored, search));
  const [canvasView, setCanvasView] = useState(() =>
    restored && checkId ? { ...restored, nodeId: checkId } : restored
  );
  const [canvasOpen, setCanvasOpen] = useState(
    () =>
      search.get('mode') === 'canvas' ||
      (Boolean(checkId) && !linearSteps(workflow)) ||
      (!search.has('recording') && Boolean(restored?.authoring || (restored?.nodeId && restored.viewport)))
  );
  const openCanvas = (nodeId = canvasView?.nodeId ?? '') => {
    setCanvasView({
      name,
      canvas: workflow,
      nodeId,
      ...(canvasView?.viewport ? { viewport: canvasView.viewport } : {})
    });
    setCanvasOpen(true);
  };
  return { canvasView, setCanvasView, canvasOpen, setCanvasOpen, openCanvas };
}
export function useEditorDraft(
  initial: WorkflowDraft | undefined,
  checkpoint: EditorCheckpoint | undefined,
  search: URLSearchParams
) {
  const [restored] = useState(() => (checkpoint ? readCheckpoint(checkpoint) : undefined));
  const [draft, setDraft] = useState(initial);
  const [name, setName] = useState(restored?.name ?? initial?.name ?? '');
  const [initialCanvas] = useState(() =>
    initial
      ? normalizeEditableWorkflow(readGraphEditor(initial.definitionJson))
      : createDefaultPlanWorkflow(search.get('mode') === 'canvas' ? 'canvas' : 'linear')
  );
  const [workflow, setWorkflow] = useState<WorkflowJSON>(restored?.canvas ?? initialCanvas);
  const snapshotRef = useRef<(() => WorkflowJSON) | undefined>(undefined);
  const viewportRef = useRef<(() => EditorViewport) | undefined>(undefined);
  const state = { draft, setDraft, name, setName, workflow, setWorkflow, snapshotRef, viewportRef, restored };
  const [canvasRevision, setCanvasRevision] = useState(0);
  const { canvasView, setCanvasView, ...presentation } = useCanvasPresentation(restored, search, name, workflow);
  const getViewport = () => viewportRef.current?.() ?? canvasView?.viewport;
  const replace = (value: { name: string; canvas: WorkflowJSON }, checkId = '') => {
    const viewport = getViewport();
    if (checkId) presentation.setCanvasOpen(!linearSteps(value.canvas));
    setCanvasView({ ...value, nodeId: checkId, ...(viewport ? { viewport } : {}) });
    state.setName(value.name);
    state.setWorkflow(value.canvas);
    state.snapshotRef.current = undefined;
    setCanvasRevision(value => value + 1);
  };
  const captureCanvas = () => {
    const snapshot = snapshotRef.current?.();
    if (snapshot) setWorkflow(current => mergeWorkflow(snapshot, current));
    const viewport = state.viewportRef.current?.();
    if (viewport) setCanvasView({ name: state.name, canvas: state.workflow, nodeId: '', viewport });
  };
  const snapshot = () => ({
    name,
    canvas: snapshotRef.current ? mergeWorkflow(snapshotRef.current(), workflow) : workflow
  });
  const authoring = useWorkflowAuthoring({ initial: restored?.authoring, snapshot, replace });
  return {
    ...state,
    initialCanvas,
    authoring,
    canvasRevision,
    canvasView,
    getViewport,
    focusEditorNode: (nodeId: string) => replace(snapshot(), nodeId),
    replace,
    captureCanvas,
    ...presentation,
    openSteps: () => {
      captureCanvas();
      snapshotRef.current = undefined;
      presentation.setCanvasOpen(false);
    }
  };
}
