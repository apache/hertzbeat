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

import { loadEditorCheckpoint } from '../api/editor-checkpoint-api';
import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  loadWorkflows,
  loadWorkflow,
  loadWorkflowVersion,
  loadWorkflowRuns,
  loadWorkflowRun,
  loadWorkflowActions,
  cancelWorkflowRun
} from '../api/workflow-api';
import { inspectionQueryKeys as keys } from '../model/inspection-query-keys';
import { workflowIsActive } from '../model/workflow-contract';
import { childInputs } from '../model/child-input-bindings';
export const useWorkflowList = () => useQuery({ queryKey: keys.workflows(), queryFn: loadWorkflows });
export const useWorkflow = (id = '') =>
  useQuery({ queryKey: keys.workflow(id), queryFn: () => loadWorkflow(id), enabled: Boolean(id) });
export const useChildWorkflowVersion = (reference: string) =>
  useQuery({
    queryKey: keys.workflowVersion(reference),
    queryFn: async () => {
      const version = await loadWorkflowVersion(reference);
      return { name: version.name, inputs: childInputs(version.snapshotJson, reference) };
    },
    enabled: Boolean(reference),
    staleTime: Infinity
  });
export const useWorkflowRuns = (id: string) =>
  useQuery({
    queryKey: keys.workflowRuns(id),
    queryFn: () => loadWorkflowRuns(id),
    enabled: Boolean(id),
    refetchInterval: 2000
  });
export function useWorkflowRun(runId: string) {
  const client = useQueryClient();
  const cancellingRef = useRef(false);
  const [cancelling, setCancelling] = useState(false);
  const run = useQuery({
    queryKey: keys.workflowRun(runId),
    queryFn: () => loadWorkflowRun(runId),
    enabled: Boolean(runId),
    refetchInterval: query => (workflowIsActive(query.state.data?.status) ? 1000 : false)
  });
  const active = workflowIsActive(run.data?.status);
  const receipts = useQuery({
    queryKey: keys.workflowActions(runId, run.data?.status),
    queryFn: () => loadWorkflowActions(runId),
    enabled: Boolean(runId),
    refetchInterval: active ? 1000 : false
  });
  const [failed, setFailed] = useState(false);
  const cancel = async () => {
    if (cancellingRef.current || !active || run.data?.cancelRequested) return;
    cancellingRef.current = true;
    setCancelling(true);
    setFailed(false);
    try {
      const accepted = await cancelWorkflowRun(runId);
      await client.cancelQueries({ queryKey: keys.workflowRun(runId), exact: true });
      client.setQueryData(keys.workflowRun(runId), accepted);
    } catch {
      const current = await run.refetch();
      setFailed(current.isError || workflowIsActive(current.data?.status));
    } finally {
      cancellingRef.current = false;
      setCancelling(false);
    }
  };
  return { run, receipts, active, failed: failed && active, cancelling, cancel };
}

export const useEditorCheckpoint = (id: string) =>
  useQuery({
    queryKey: keys.editorCheckpoint(id),
    queryFn: () => loadEditorCheckpoint(id),
    enabled: Boolean(id)
  });
