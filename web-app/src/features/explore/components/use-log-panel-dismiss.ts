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

import { useEffect, type RefObject } from 'react';

// The rail is nonmodal. Leave row selection, controls and portalled menus usable on the first click.
const interactive = [
  'button',
  'a',
  'input',
  'select',
  'textarea',
  'label',
  '[contenteditable="true"]',
  '[data-log-index]',
  '[role="button"]',
  '[role="menu"]',
  '[role="listbox"]',
  '[role="dialog"]',
  '[role="alertdialog"]',
  '.ant-modal-root',
  '.ant-drawer'
].join(',');

export function useLogPanelDismiss(ref: RefObject<HTMLElement>, onClose: (() => void) | undefined) {
  useEffect(() => {
    const panel = ref.current;
    if (!panel || !onClose) return;
    const dismiss = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element) || panel.contains(target) || target.closest(interactive)) return;
      if (!panel.querySelector('[role="dialog"]')) onClose();
    };
    const owner = panel.ownerDocument;
    owner.addEventListener('click', dismiss, true);
    return () => owner.removeEventListener('click', dismiss, true);
  }, [ref, onClose]);
}
