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
import { useQuery } from '@tanstack/react-query';
import { useSession } from '@/core/auth/session-context';
import { loadRecording } from '../api/recording-workspace-api';
import { inspectionQueryKeys as keys } from '../model/inspection-query-keys';
import { workspaceContextValid, workspaceOwner } from '../model/workspace-authoring';

export function useRecordingSource(id: string) {
  const { session } = useSession();
  const owner = workspaceOwner(session);
  const allowed = session?.roles.includes('ADMIN') ?? false;
  const valid = id !== 'new' && workspaceContextValid(id);
  const query = useQuery({
    queryKey: keys.recording(owner, id),
    queryFn: () => loadRecording(id),
    enabled: allowed && valid,
    retry: false,
    refetchOnMount: 'always',
    refetchOnWindowFocus: false
  });
  let error = '';
  if (!allowed) error = 'common.permission.roleRequiredTitle';
  else if (!valid || query.isError) error = 'inspection.recorder.loadFailed';
  return {
    owner,
    draft: query.data,
    loading: allowed && valid && !query.isFetchedAfterMount,
    error
  };
}
