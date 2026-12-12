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
import { z } from 'zod';
import { apiMessageGet, apiMessagePostWithErrorEnvelope } from '@/core/http/api-message';
import type { EditorCheckpoint, EditorContent } from '../model/editor-checkpoint';
const path = '/api/inspection-editor-checkpoints';
const record = z
  .object({
    id: z.string().uuid(),
    revision: z.number().int(),
    editorSessionId: z.string().uuid(),
    workflowId: z.string().nullable(),
    baseDraftVersion: z.number().int(),
    editorJson: z.string(),
    updatedAt: z.number()
  })
  .strict();
export const loadEditorCheckpoint = (id: string) =>
  apiMessageGet(`${path}/${encodeURIComponent(id)}`).then(value => record.parse(value));
export const saveEditorCheckpoint = async (input: {
  content: EditorContent;
  previous?: EditorCheckpoint | undefined;
  editorSessionId: string;
  workflowId?: string | undefined;
  baseDraftVersion: number;
  createRequestId?: string | undefined;
}) => {
  if (!input.previous && !z.string().uuid().safeParse(input.createRequestId).success)
    throw new Error('INVALID_EDITOR_CHECKPOINT_CREATE_REQUEST_ID');
  const value = await apiMessagePostWithErrorEnvelope(path, {
    id: input.previous?.id ?? null,
    expectedRevision: input.previous?.revision ?? 0,
    expectedEditorSessionId: input.previous?.editorSessionId ?? null,
    editorSessionId: input.editorSessionId,
    workflowId: input.workflowId ?? null,
    baseDraftVersion: input.baseDraftVersion,
    editorJson: JSON.stringify(input.content),
    createRequestId: input.previous ? null : input.createRequestId
  });
  return record.parse(value);
};
