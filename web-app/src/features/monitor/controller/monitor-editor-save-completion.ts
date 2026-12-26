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

import { entityQueryKeys } from '@/features/entity/queries';
import { buildMonitorListPath } from '@/shared/navigation/app-paths';
import { servicePerformanceQueryKey } from '@/shared/service-catalog/service-profile';

import type { MonitorEditorCommandInput } from './monitor-editor-command-model';
import { monitorQueryKeys } from './monitor-query-keys';

export function markAcknowledgedMonitorSave(input: MonitorEditorCommandInput) {
  void input.queryClient.invalidateQueries({ queryKey: monitorQueryKeys.lists(), refetchType: 'none' });
  if (input.mode === 'edit' && input.id !== undefined) {
    void input.queryClient.invalidateQueries({
      queryKey: monitorQueryKeys.detail(input.id),
      exact: true,
      refetchType: 'none'
    });
  }
  if (input.catalog) {
    const { entityId } = input.catalog;
    void input.queryClient.invalidateQueries({ queryKey: entityQueryKeys.detail(entityId), exact: true });
    void input.queryClient.invalidateQueries({ queryKey: entityQueryKeys.monitorPages(entityId) });
    void input.queryClient.invalidateQueries({ queryKey: entityQueryKeys.lists() });
    void input.queryClient.invalidateQueries({ queryKey: servicePerformanceQueryKey });
  }
}

/** Reports and navigates after the write endpoint has acknowledged the save. */
export function completeAcknowledgedMonitorSave(input: MonitorEditorCommandInput) {
  void input.message.success(input.text.saveSuccess);
  if (!input.draft) return;
  const target =
    input.mode === 'edit' || input.catalog ? input.returnTo : buildMonitorListPath({ app: input.draft.monitor.app });
  input.saved?.();
  void input.navigate(target);
}
