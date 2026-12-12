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
import type { AuthoringInputs } from '../model/authoring';
import { App } from 'antd';
import {
  applicationRoutePaths,
  buildInspectionWorkflowEditPath,
  inspectionRoutePaths
} from '@/shared/navigation/app-paths';
import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { WorkflowJSON } from '@flowgram.ai/free-layout-editor';
import { createEditorCheckpointWriter } from './editor-checkpoint-writer';
import type { EditorCheckpoint, EditorViewport } from '../model/editor-checkpoint';
import type { WorkflowDraft } from '../model/workflow-contract';
import { inspectionQueryKeys } from '../model/inspection-query-keys';
import { mergeWorkflow } from '../flowgram/workflow';
type Resource = 'credentials' | 'browserSessions' | 'modelCenter';
type HandoffOptions = {
  authoring?: AuthoringInputs | undefined;
  checkpoint: EditorCheckpoint | undefined;
  draft: WorkflowDraft | undefined;
  name: string;
  workflow: WorkflowJSON;
  snapshotRef: MutableRefObject<(() => WorkflowJSON) | undefined>;
  viewportRef: MutableRefObject<(() => EditorViewport) | undefined>;
  canvasView?: { viewport?: EditorViewport } | undefined;
};
export function useEditorCheckpointHandoff(options: HandoffOptions) {
  const { modal } = App.useApp();
  const { t } = useTranslation();
  const navigation = useCheckpointNavigation();
  const client = useQueryClient();
  const session = useRef(crypto.randomUUID());
  const leaving = useRef(false);
  const active = useRef(false);
  const previous = useRef(options.checkpoint);
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const [writeCheckpoint] = useState(createEditorCheckpointWriter);
  const openResource = (nodeId: string, resource: Resource) => {
    if (active.current) return;
    active.current = true;
    let cancelled = false;
    let writing = false;
    modal.confirm({
      title: t('inspection.checkpoint.prompt'),
      okText: t('inspection.checkpoint.saveContinue'),
      cancelText: t('common.cancel'),
      onCancel: () => {
        cancelled = true;
        active.current = writing;
      },
      onOk: async () => {
        if (writing || cancelled) return;
        writing = true;
        setPending(true);
        setError(undefined);
        try {
          const saved = await persistCheckpoint(options, previous.current, session.current, nodeId, writeCheckpoint);
          if (!navigation.active()) return;
          previous.current = saved;
          if (cancelled) return;
          client.setQueryData(inspectionQueryKeys.editorCheckpoint(saved.id), saved);
          leaving.current = true;
          await navigation.open(saved.id, options.draft?.id, resource);
        } catch (failure) {
          if (!navigation.active()) return;
          leaving.current = false;
          setError(checkpointError(failure));
        } finally {
          active.current = false;
          writing = false;
          if (navigation.active()) setPending(false);
        }
      }
    });
  };
  return {
    openCredentials: (id: string) => openResource(id, 'credentials'),
    openSessions: (id: string) => openResource(id, 'browserSessions'),
    openModels: (id: string) => openResource(id, 'modelCenter'),
    leaving,
    pending: () => pending || active.current || writeCheckpoint.unresolved(),
    error
  };
}

function checkpointError(failure: unknown) {
  return failure instanceof Error && /^[A-Z_]+$/.test(failure.message)
    ? failure.message
    : 'EDITOR_CHECKPOINT_SAVE_FAILED';
}

function persistCheckpoint(
  options: HandoffOptions,
  previous: EditorCheckpoint | undefined,
  editorSessionId: string,
  nodeId: string,
  writeCheckpoint: ReturnType<typeof createEditorCheckpointWriter>
) {
  const canvas = options.snapshotRef.current
    ? mergeWorkflow(options.snapshotRef.current(), options.workflow)
    : options.workflow;
  const viewport = options.viewportRef.current?.() ?? options.canvasView?.viewport;
  return writeCheckpoint({
    previous,
    editorSessionId,
    workflowId: options.draft?.id,
    baseDraftVersion: options.draft?.draftVersion ?? 0,
    content: {
      name: options.name,
      canvas,
      nodeId,
      ...(viewport ? { viewport } : {}),
      ...(options.authoring && (options.authoring.instruction || options.authoring.model)
        ? {
            authoring: {
              instruction: options.authoring.instruction,
              model: options.authoring.model,
              vision: options.authoring.vision,
              scope: options.authoring.scope
            }
          }
        : {})
    }
  });
}

function useCheckpointNavigation() {
  const navigate = useNavigate();
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  return {
    active: () => alive.current,
    open: async (checkpointId: string, workflowId: string | undefined, resource: Resource) => {
      const base = workflowId ? buildInspectionWorkflowEditPath(workflowId) : inspectionRoutePaths.create;
      const path = `${base}?checkpoint=${checkpointId}`;
      await navigate(path, { replace: true });
      await navigate(`${applicationRoutePaths[resource]}?returnTo=${encodeURIComponent(path)}`);
    }
  };
}
