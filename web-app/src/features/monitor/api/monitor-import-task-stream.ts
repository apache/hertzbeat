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

import { openBrowserEventStream } from '@/core/http/event-stream';
import { shareShellNotifications } from '@/core/http/event-stream-notifications';

import { parseMonitorImportTaskReread } from './monitor-import-task-schema';

const managerSseEndpoint = '/api/manager/sse/subscribe';
const importTaskEventNames = ['manager-ready', 'IMPORT_TASK_EVENT'] as const;
const retryUnavailableMs = 30_000;
type CanonicalReread = (eventName: (typeof importTaskEventNames)[number] | 'resync') => void;

export function openMonitorImportTaskStream(handlers: {
  scope?: string | undefined;
  onCanonicalReread: CanonicalReread;
}) {
  let stream: { close: () => void } | undefined;
  const close = () => {
    stream?.close();
    stream = undefined;
  };
  const update = () => {
    if (document.visibilityState === 'hidden') close();
    else
      stream ??= shareShellNotifications(
        handlers.scope,
        'monitor-imports',
        notifyPeers => subscribeToImports(handlers.onCanonicalReread, notifyPeers),
        () => handlers.onCanonicalReread('resync')
      );
  };
  document.addEventListener('visibilitychange', update);
  update();
  return {
    close: () => {
      document.removeEventListener('visibilitychange', update);
      close();
    }
  };
}

function subscribeToImports(reread: CanonicalReread, notifyPeers: () => void) {
  let retry: ReturnType<typeof setTimeout> | undefined;
  let stream: ReturnType<typeof openBrowserEventStream>;
  const changed: CanonicalReread = reason => {
    notifyPeers();
    reread(reason);
  };
  const connect = () => {
    stream = openBrowserEventStream(managerSseEndpoint, {
      eventNames: importTaskEventNames,
      onOpen: () => undefined,
      onRetrying: () => undefined,
      onUnavailable: () => {
        stream.close();
        retry = setTimeout(connect, retryUnavailableMs);
        changed('resync');
      },
      onEvent: (eventName, payload) => {
        if (parseMonitorImportTaskReread(payload)) changed(eventName as (typeof importTaskEventNames)[number]);
      }
    });
  };
  connect();
  return {
    close() {
      clearTimeout(retry);
      stream.close();
    }
  };
}
