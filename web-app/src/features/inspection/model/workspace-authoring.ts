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
import { buildInspectionWorkflowEditPath, inspectionRoutePaths } from '@/shared/navigation/app-paths';
import type { EditorCheckpoint } from './editor-checkpoint';

export function workspaceOwner(session?: { workspaceId: string | null; username: string | null }) {
  return JSON.stringify([session?.workspaceId, session?.username]);
}
export const workspaceContextValid = (value: string) =>
  value === 'new' || /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value);

export function manualWorkspacePath(context: string, checkpoint: Pick<EditorCheckpoint, 'id' | 'workflowId'>) {
  const { id, workflowId } = checkpoint;
  if (context === 'new' || !workspaceContextValid(context) || id !== context) return undefined;
  if (workflowId && (workflowId === 'new' || !workspaceContextValid(workflowId))) return undefined;
  const base = workflowId ? buildInspectionWorkflowEditPath(workflowId) : inspectionRoutePaths.create;
  return `${base}?checkpoint=${id}`;
}
