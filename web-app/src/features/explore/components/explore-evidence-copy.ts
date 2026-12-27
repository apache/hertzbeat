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

type CopyStatus = 'idle' | 'copied' | 'failed';
type CopyAnnouncement = { status: CopyStatus; owner: string; sequence: number };
const COPY_STATUS_DURATION_MS = 4_000;

export function useEvidenceCopy(text: string) {
  const [announcement, setAnnouncement] = useState<CopyAnnouncement>({ status: 'idle', owner: '', sequence: 0 });
  const timer = useRef<number | undefined>(undefined);
  const mounted = useRef(false);
  const request = useRef(0);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      request.current += 1;
      window.clearTimeout(timer.current);
    };
  }, [text]);

  const announce = (status: Exclude<CopyStatus, 'idle'>) => {
    window.clearTimeout(timer.current);
    setAnnouncement(current => ({ status, owner: text, sequence: current.sequence + 1 }));
    timer.current = window.setTimeout(
      () => setAnnouncement(current => (current.owner === text ? { ...current, status: 'idle' } : current)),
      COPY_STATUS_DURATION_MS
    );
  };

  const copy = async () => {
    const currentRequest = ++request.current;
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
      else if (!copyDuringUserGesture(text)) throw new Error('Clipboard write unavailable');
      if (mounted.current && request.current === currentRequest) announce('copied');
    } catch {
      if (mounted.current && request.current === currentRequest) announce('failed');
    }
  };
  return { copy, sequence: announcement.sequence, status: announcement.owner === text ? announcement.status : 'idle' };
}

function copyDuringUserGesture(text: string) {
  if (!navigator.userActivation?.isActive) return false;
  let written = false;
  const onCopy = (event: ClipboardEvent) => {
    if (!event.isTrusted) return;
    event.preventDefault();
    const data = event.clipboardData;
    if (!data) return;
    try {
      data.setData('text/plain', text);
      written = data.types.includes('text/plain') && data.getData('text/plain') === text;
    } catch {
      written = false;
    }
  };
  document.addEventListener('copy', onCopy, { once: true });
  try {
    return document.execCommand('copy') && written;
  } finally {
    document.removeEventListener('copy', onCopy);
  }
}

function isRecordCopy(event: React.KeyboardEvent<HTMLElement>) {
  if (event.key.toLowerCase() !== 'c' || event.ctrlKey === event.metaKey) return false;
  if (event.shiftKey || event.altKey || window.getSelection()?.isCollapsed === false) return false;
  const target = event.target;
  return (
    target instanceof Element &&
    event.currentTarget.contains(target) &&
    !target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')
  );
}

export function useLogRecordCopy(json: string, current: boolean) {
  const { copy, sequence, status } = useEvidenceCopy(json);
  const onCopyKey = (event: React.KeyboardEvent<HTMLElement>) => {
    if (!current || event.defaultPrevented || event.nativeEvent.isComposing || !isRecordCopy(event)) return;
    event.preventDefault();
    void copy();
  };
  return { copy, onCopyKey, status, sequence };
}
