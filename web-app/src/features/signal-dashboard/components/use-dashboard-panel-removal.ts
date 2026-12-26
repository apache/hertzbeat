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

import { useCallback, useRef } from 'react';
import { useSourceScopedValue } from '@/shared/query-context';
import type { HertzBeatDashboardDocument } from '@/platform/perses';
import { removeDashboardPanel, restoreRemovedDashboardPanel } from '../model/signal-dashboard-authoring';
import type { DashboardViewProps } from '../model/signal-dashboard-view-model';

type Removal = { id: string; before: HertzBeatDashboardDocument };

export function useDashboardPanelRemoval({ state, actions }: DashboardViewProps) {
  const document = state.document!;
  const scope = JSON.stringify([
    state.runtimeIdentity,
    document.metadata.name,
    state.editor?.mode,
    state.active?.revision
  ]);
  const { value: removed, setValue } = useSourceScopedValue<Removal | undefined>(scope, undefined);
  const pendingFocus = useRef<string | undefined>(undefined);
  const restoreFocus = useCallback((id: string, button: HTMLButtonElement | null) => {
    if (!button || pendingFocus.current !== id) return;
    pendingFocus.current = undefined;
    button.focus();
  }, []);
  const editable = state.canWrite && !!state.editor && state.editor.mode !== 'upgrade' && !state.busy;
  const remove = (id: string) => {
    if (!Object.hasOwn(document.spec.panels, id)) return;
    actions.update(removeDashboardPanel(document, id));
    setValue({ id, before: document });
  };
  const canUndo =
    editable &&
    removed &&
    !Object.hasOwn(document.spec.panels, removed.id) &&
    Object.keys(document.spec.panels).length < 24;
  const undo = () => {
    if (!removed) return;
    const updated = restoreRemovedDashboardPanel(document, removed.before, removed.id);
    if (updated === document) return;
    pendingFocus.current = removed.id;
    actions.update(updated);
    setValue(undefined);
  };
  return { restoreFocus, remove: editable ? remove : undefined, undo: canUndo ? undo : undefined };
}
