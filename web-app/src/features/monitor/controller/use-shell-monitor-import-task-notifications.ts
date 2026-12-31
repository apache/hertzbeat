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

import { useQueryClient } from '@tanstack/react-query';
import { App } from 'antd';
import type { TFunction } from 'i18next';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { useSession } from '@/core/auth/session-context';
import { shellNotificationScope } from '@/core/http/event-stream-notifications';
import { loadMonitorImportTasks } from '../api/monitor-import-api';
import { openMonitorImportTaskStream } from '../api/monitor-import-task-stream';
import type { MonitorImportTask } from '../model/monitor-import-model';
import { monitorQueryKeys } from './monitor-query-keys';

type Notification = ReturnType<typeof App.useApp>['notification'];
type Delivery = { notification: Notification; t: TFunction };

export function useShellMonitorImportTaskNotifications() {
  const scope = shellNotificationScope(useSession().session);
  const queryClient = useQueryClient();
  const { notification } = App.useApp();
  const { t } = useTranslation();
  const delivery = useRef<Delivery>({ notification, t });
  useEffect(() => {
    delivery.current = { notification, t };
  }, [notification, t]);

  useEffect(() => {
    const observed = new Map<string, string>();
    let mounted = true;
    let active: AbortController | null = null;
    let pending = false;
    let baselineEstablished = false;
    const reread = async () => {
      if (active) {
        pending = true;
        return;
      }
      do {
        pending = false;
        active = new AbortController();
        try {
          const tasks = await loadMonitorImportTasks(active.signal);
          if (!mounted) return;
          const completedTransition = publishChangedTasks(delivery.current, observed, tasks, !baselineEstablished);
          baselineEstablished = true;
          if (completedTransition) {
            await queryClient.refetchQueries(
              { queryKey: monitorQueryKeys.lists(), type: 'active' },
              { cancelRefetch: false }
            );
          }
          await queryClient.refetchQueries(
            { queryKey: monitorQueryKeys.importTasks(), type: 'active' },
            { cancelRefetch: false }
          );
        } catch {
          // Canonical task reads fail closed without projecting transport details.
        } finally {
          active = null;
        }
      } while (mounted && pending);
    };
    let stream: ReturnType<typeof openMonitorImportTaskStream> | undefined;
    try {
      stream = openMonitorImportTaskStream({ scope, onCanonicalReread: () => void reread() });
    } catch {
      // Import submission and explicit task reads remain available without SSE.
    }
    return () => {
      mounted = false;
      pending = false;
      active?.abort();
      stream?.close();
    };
  }, [queryClient, scope]);
}

function publishChangedTasks(
  delivery: Delivery,
  observed: Map<string, string>,
  tasks: MonitorImportTask[],
  baseline: boolean
) {
  let completedTransition = false;
  for (const task of tasks) {
    const fingerprint = `${task.status}:${task.progress}:${task.errorCode ?? ''}`;
    const previous = observed.get(task.taskId);
    if (previous === fingerprint) continue;
    observed.set(task.taskId, fingerprint);
    if (baseline && task.status !== 'IN_PROGRESS') continue;
    publishTask(delivery, task);
    const newlyObservedAfterBaseline = !baseline && previous === undefined;
    if (task.status === 'COMPLETED' && (newlyObservedAfterBaseline || previous?.startsWith('IN_PROGRESS:'))) {
      completedTransition = true;
    }
  }
  return completedTransition;
}

function publishTask(delivery: Delivery, task: MonitorImportTask) {
  delivery.notification.open({
    key: `monitor-import:${task.taskId}`,
    type: importTaskNotificationType(task),
    message: delivery.t('shell.importTasks.title'),
    description: importTaskDescription(delivery.t, task),
    duration: task.status === 'IN_PROGRESS' ? 0 : 4.5
  });
}

function importTaskNotificationType(task: MonitorImportTask) {
  if (task.status === 'IN_PROGRESS') return 'info' as const;
  if (task.status === 'COMPLETED') return 'success' as const;
  return 'error' as const;
}

function importTaskDescription(t: TFunction, task: MonitorImportTask) {
  if (task.status === 'IN_PROGRESS') return t('shell.importTasks.progress', { progress: task.progress });
  if (task.status === 'COMPLETED') return t('shell.importTasks.success');
  return t(`monitor.import.task.failure.${task.errorCode ?? 'IMPORT_FAILED'}`);
}
