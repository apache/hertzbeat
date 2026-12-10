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
import { NekoViewer } from '@/platform/neko';
import type { BrowserWorkspaceView } from '../model/browser-workspace';

export function BrowserWorkspaceDesktop({ state }: { state: BrowserWorkspaceView }) {
  const desktop = state.desktop;
  if (!desktop) return null;
  return (
    <NekoViewer
      serverUrl={desktop.serverUrl}
      sessionId={desktop.sessionId}
      disabled={state.inputBlocked ?? state.busy}
      attachDesktop={state.attachDesktop}
      refresh={async () => {
        const snapshot = await state.perform('frame');
        return Boolean(snapshot?.desktop && !snapshot.error && !snapshot.authentication);
      }}
    />
  );
}
