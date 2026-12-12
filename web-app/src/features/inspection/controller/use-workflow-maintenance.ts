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
import { usePlanDeletionConfirmation } from './use-plan-deletion-confirmation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { inspectionQueryKeys as keys } from '../model/inspection-query-keys';
import { loadWorkflowVersion } from '../api/workflow-api';
import { frozenCanvas } from '../model/workflow-run-view';
import {
  loadDeletionPreview,
  loadPublishedRevisions,
  loadDeletionJobs,
  loadMaintenanceHistory,
  deleteWorkflow,
  deleteWorkflowRuns,
  retireWorkflowRevision,
  retryDeletion
} from '../api/workflow-maintenance-api';
export function useMaintenanceAction() {
  const client = useQueryClient();
  const inflight = useRef(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const perform = async (operation: () => Promise<unknown>, done?: () => void) => {
    if (inflight.current) return;
    inflight.current = true;
    setBusy(true);
    setFailed(false);
    try {
      await operation();
      await client.invalidateQueries({ queryKey: keys.root });
      done?.();
    } catch {
      setFailed(true);
    } finally {
      inflight.current = false;
      setBusy(false);
    }
  };
  return { busy, failed, perform };
}
export function useWorkflowMaintenance(id: string, close: () => void) {
  const action = useMaintenanceAction();
  const [activeTab, setActiveTab] = useState('versions');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string[]>([]);
  const [reference, setReference] = useState('');
  const [confirmation, setConfirmation] = useState<string>();
  const requestId = useRef(crypto.randomUUID());
  const data = useMaintenanceData(id, page, reference, confirmation === 'workflow');
  const deletion = usePlanDeletionConfirmation(confirmation === 'workflow', data.preview);
  const ask = (value: string) => {
    requestId.current = crypto.randomUUID();
    setConfirmation(value);
  };
  const confirm = () => {
    if (!confirmation || (confirmation === 'workflow' && deletion.deletionBlocked)) return;
    return action.perform(
      async () => {
        if (confirmation === 'workflow' && deletion.deletionSnapshot) {
          await deleteWorkflow(requestId.current, id, deletion.deletionSnapshot.token, deletion.stopSchedule);
        } else if (confirmation === 'runs') await deleteWorkflowRuns(requestId.current, selected);
        else if (confirmation) await retireWorkflowRevision(confirmation);
      },
      () => {
        setConfirmation(undefined);
        setSelected([]);
        if (confirmation === 'workflow') close();
      }
    );
  };
  return {
    ...action,
    activeTab,
    setActiveTab,
    page,
    changePage: (value: number) => {
      setPage(value);
      setSelected([]);
    },
    selected,
    setSelected,
    reference,
    setReference,
    confirmation,
    cancel: () => {
      if (!action.busy) setConfirmation(undefined);
    },
    ...deletion,
    ...data,
    ask,
    confirm
  };
}
export function useDeletionJobs() {
  const action = useMaintenanceAction();
  const jobs = useQuery({ queryKey: keys.deletionJobs(), queryFn: loadDeletionJobs, refetchInterval: 5000 });
  return { ...action, jobs, retry: (id: string) => action.perform(() => retryDeletion(id)) };
}

function useMaintenanceData(id: string, page: number, reference: string, confirming: boolean) {
  const preview = useQuery({
    queryKey: keys.deletionPreview(id),
    queryFn: () => loadDeletionPreview(id),
    enabled: confirming
  });
  const versions = useQuery({ queryKey: keys.revisions(id), queryFn: () => loadPublishedRevisions(id) });
  const history = useQuery({
    queryKey: keys.maintenanceHistory(id, page),
    queryFn: () => loadMaintenanceHistory(id, page),
    refetchInterval: 3000
  });
  const version = useQuery({
    queryKey: keys.maintenanceVersion(reference),
    queryFn: () => loadWorkflowVersion(reference),
    enabled: Boolean(reference)
  });
  const canvas = version.data
    ? frozenCanvas({ snapshotJson: version.data.snapshotJson, workflowRef: reference })
    : undefined;
  return { preview, versions, history, version, canvas };
}
