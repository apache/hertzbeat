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

import { useEffect, useRef, useState } from 'react';
import type { SampleRange } from '../model/extraction-suggestion';

type Selected = { range: SampleRange; left: number; top: number };
function messageSelection(dialog: Element, sample: string): Selected | 'invalid' | undefined {
  const selection = dialog.ownerDocument.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed) return undefined;
  const range = selection.getRangeAt(0);
  if (!dialog.contains(range.commonAncestorContainer)) return 'invalid';
  const start = range.startContainer;
  const el = start instanceof Element ? start : start.parentElement;
  const message = el?.closest('section[data-log-finding-text], [data-field="body"] [data-log-finding-text]');
  if (!message?.contains(range.endContainer) || message.textContent !== sample || !range.toString().trim())
    return 'invalid';
  const before = range.cloneRange();
  before.selectNodeContents(message);
  before.setEnd(range.startContainer, range.startOffset);
  const offset = before.toString().length;
  const end = offset + range.toString().length;
  if (sample.slice(offset, end) !== range.toString()) return 'invalid';
  const rect = range.getBoundingClientRect();
  return {
    range: { start: offset, end },
    left: Math.max(0, Math.min(rect.left, window.innerWidth - 150)),
    top: Math.max(0, Math.min(rect.bottom + 4, window.innerHeight - 32))
  };
}

export function useExtractionSelection(sample: string) {
  const anchor = useRef<HTMLSpanElement>(null);
  const [selection, setSelection] = useState<ReturnType<typeof messageSelection>>();
  useEffect(() => {
    const dialog = anchor.current?.closest('[role="dialog"]');
    if (!dialog) return;
    const update = () => setSelection(messageSelection(dialog, sample));
    update();
    document.addEventListener('selectionchange', update);
    window.addEventListener('scroll', update, true);
    window.addEventListener('resize', update);
    return () => {
      document.removeEventListener('selectionchange', update);
      window.removeEventListener('scroll', update, true);
      window.removeEventListener('resize', update);
    };
  }, [sample]);
  return { anchor, selection };
}
