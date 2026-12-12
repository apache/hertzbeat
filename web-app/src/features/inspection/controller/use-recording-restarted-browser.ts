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
import { useEffect, useRef } from 'react';
import type { BrowserWorkspaceView } from '../model/browser-workspace';

export function useRecordingRestartedBrowser(
  browser: BrowserWorkspaceView,
  runId: string,
  nextScope: string,
  enabled: () => boolean
) {
  const previous = useRef(runId);
  const { scope, busy, select, perform } = browser;
  useEffect(() => {
    if (previous.current === runId || busy || !nextScope) return;
    if (!enabled()) {
      previous.current = runId;
      return;
    }
    if (scope !== nextScope) {
      select(nextScope);
      return;
    }
    previous.current = runId;
    select(scope);
    void perform('take');
  }, [runId, nextScope, scope, busy, select, perform, enabled]);
}
