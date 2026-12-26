/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { useEffect, type RefObject } from 'react';

export function useLogFindingShortcut(save: (() => void) | undefined, toolbar?: RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (!save) return;
    const dialog = toolbar?.current?.closest<HTMLElement>('[role="dialog"]');
    if (toolbar && !dialog) return;
    const onKey = (event: Event) => {
      if (!(event instanceof KeyboardEvent)) return;
      if (
        event.defaultPrevented ||
        event.key.toLowerCase() !== 's' ||
        event.metaKey === event.ctrlKey ||
        event.altKey ||
        event.shiftKey
      )
        return;
      if (!dialog && document.querySelector('[role="dialog"]')) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest('input,textarea'))) return;
      event.preventDefault();
      save();
    };
    const target = dialog ?? document;
    target.addEventListener('keydown', onKey);
    return () => target.removeEventListener('keydown', onKey);
  }, [save, toolbar]);
}
