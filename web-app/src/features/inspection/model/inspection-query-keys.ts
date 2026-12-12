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

export const inspectionQueryKeys = {
  recordingExecutors: (owner: string) => [...inspectionQueryKeys.root, 'recording-executors', owner] as const,
  recording: (owner: string, id: string) => [...inspectionQueryKeys.root, 'recording', owner, id] as const,
  workspaceSource: (owner: string, id: string) => [...inspectionQueryKeys.root, 'workspace-source', owner, id] as const,
  maintenanceVersion: (reference: string) => [...inspectionQueryKeys.root, 'maintenance-version', reference] as const,
  deletionJobs: () => [...inspectionQueryKeys.root, 'deletion-jobs'] as const,
  deletionPreview: (id: string) => [...inspectionQueryKeys.root, 'deletion-preview', id] as const,
  revisions: (id: string) => [...inspectionQueryKeys.root, 'revisions', id] as const,
  maintenanceHistory: (id: string, page: number) =>
    [...inspectionQueryKeys.root, 'maintenance-history', id, page] as const,
  editorCheckpoint: (id: string) => ['inspection', 'editor-checkpoint', id] as const,
  mailReceivers: () => ['inspection', 'mail-receivers'] as const,
  root: ['inspection'] as const,
  schedule: (id: string) => [...inspectionQueryKeys.root, 'schedule', id] as const,
  workflows: () => [...inspectionQueryKeys.root, 'workflows'] as const,
  catalog: (page: number, search: string) => [...inspectionQueryKeys.workflows(), 'catalog', page, search] as const,
  workflow: (id: string) => [...inspectionQueryKeys.root, 'workflow', id] as const,
  workflowVersion: (reference: string) => [...inspectionQueryKeys.root, 'workflow-version', reference] as const,
  workflowRuns: (id: string) => [...inspectionQueryKeys.root, 'workflow-runs', id] as const,
  workflowTrajectory: (id: string, status: string) => [...inspectionQueryKeys.root, 'trajectory', id, status] as const,
  workflowReport: (id: string, status: string) => [...inspectionQueryKeys.root, 'report', id, status] as const,
  workflowEvents: (id: string, status: string) => [...inspectionQueryKeys.root, 'events', id, status] as const,
  workflowHtml: (id: string, locale: string, status: string) =>
    [...inspectionQueryKeys.root, 'html', id, locale, status] as const,
  workflowSnapshot: (id: string, file: string | null) => [...inspectionQueryKeys.root, 'snapshot', id, file] as const,
  workflowRun: (id: string) => [...inspectionQueryKeys.root, 'workflow-run', id] as const,
  workflowActions: (id: string, status: string | undefined) =>
    [...inspectionQueryKeys.root, 'workflow-actions', id, status] as const,
  tasks: () => [...inspectionQueryKeys.root, 'tasks'] as const,
  runtimeProbe: () => [...inspectionQueryKeys.root, 'runtime-probe'] as const,
  task: (id: number) => [...inspectionQueryKeys.root, 'task', id] as const,
  result: (id: number) => [...inspectionQueryKeys.root, 'result', id] as const,
  runs: (id: number) => [...inspectionQueryKeys.root, 'runs', id] as const,
  run: (id: number, runId: string) => [...inspectionQueryKeys.root, 'run', id, runId] as const,
  screenshot: (id: number, runId: string) => [...inspectionQueryKeys.run(id, runId), 'screenshot'] as const
};
