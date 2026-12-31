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

import { useLayoutEffect, useRef, type KeyboardEvent } from 'react';
import type { ServicesViewModel } from '../model/services-model';

export function useServiceDirectoryFocus(state: ServicesViewModel, directory: () => void) {
  const page = useRef<HTMLDivElement>(null);
  const selected = state.query.entityId;
  const previous = useRef(selected);
  const returning = useRef(selected ? undefined : state.returnRowId);
  const status = state.query.view === 'registered' ? state.list.kind : state.performance?.kind;
  useLayoutEffect(() => {
    const root = page.current;
    if (!root) return;
    if (selected !== previous.current) {
      returning.current = selected ? undefined : previous.current;
      previous.current = selected;
      if (selected) root.querySelector<HTMLButtonElement>('[data-service-back]')?.focus();
    }
    if (!returning.current || status === 'loading') return;
    const id = returning.current;
    returning.current = undefined;
    // A slow list must not steal the user's next interaction.
    if (document.activeElement && document.activeElement !== document.body) return;
    const row = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-service-id]')).find(
      button => button.dataset.serviceId === id
    );
    (row ?? root.querySelector<HTMLInputElement>('[data-service-search]'))?.focus();
  }, [selected, status]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!selected || event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return;
    const target = event.target;
    if (!(target instanceof Element) || !event.currentTarget.contains(target)) return;
    if (
      target.closest(
        'input, textarea, select, [contenteditable], [role="combobox"], [role="dialog"], [aria-expanded="true"]'
      )
    )
      return;
    event.preventDefault();
    directory();
  }
  return { ref: page, onKeyDown };
}
