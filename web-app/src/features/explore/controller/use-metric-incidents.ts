/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { exploreQueryKeys } from './explore-query-keys';
import { useSession } from '@/core/auth/session-context';
import { ApiMessageError } from '@/core/http/api-message';
import { listIncidents, getIncident, declareIncident, type IncidentDraft } from '../api/workspace-incident-api';

export function useIncidentWorkspace() {
  const { session } = useSession();
  return session?.authenticated && session.roles.includes('ADMIN') ? session.workspaceId : null;
}
export function useIncidentDirectory(workspace: string, page: number) {
  return useQuery({
    queryKey: exploreQueryKeys.incidentDirectory(workspace, page),
    queryFn: ({ signal }) => listIncidents(workspace, page, signal),
    retry: false
  });
}
export function useIncidentDocument(workspace: string, key: string) {
  return useQuery({
    queryKey: exploreQueryKeys.incidentDocument(workspace, key),
    queryFn: ({ signal }) => getIncident(workspace, key, signal),
    retry: false
  });
}
export function useDeclareIncident(workspace: string) {
  const client = useQueryClient();
  const { session } = useSession();
  return useMutation({
    mutationFn: (draft: IncidentDraft) => {
      if (!session?.authenticated || !session.username || session.workspaceId !== workspace)
        throw new Error('Incident workspace changed');
      return declareIncident(workspace, session.username, draft);
    },
    retry: false,
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: exploreQueryKeys.incidentDirectories(workspace) });
    }
  });
}
export function incidentFailure(error: unknown) {
  if (error instanceof ApiMessageError) {
    if (error.status === 409) return 'incident.changed';
    if (error.status === 404) return 'incident.missing';
    if (error.status === 413) return 'incident.limit';
    if (error.status === 401 || error.status === 403) return 'common.permission.additionalRequiredTitle';
  }
  return 'incident.failed';
}
