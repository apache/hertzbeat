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
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { parseRecordingRecovery, parseRecordingRecoveryBranch } from '../api/recording-workspace-api';
import { recordingRecoveryKey, type RecordingRecovery } from '../model/recording-workspace';

type Entry = { key: string; raw: string; value: RecordingRecovery; updatedAt: number };
type RecoveryContext = {
  prefix: string;
  key: string;
  source: { current: Entry | undefined };
  adopted: { current: boolean };
  current: { current: RecordingRecovery | undefined };
  setValue: (value: RecordingRecovery | undefined) => void;
  setError: (value: string) => void;
  dismissFallback: () => void;
};
/** Independent recovery branches are not executor identities and cannot acquire control. */
export function useRecordingRecovery(owner: string, id: string, fallback?: RecordingRecovery) {
  const prefix = recordingRecoveryKey(owner, id);
  const [branch] = useState(() => crypto.randomUUID());
  const [initial] = useState(() => read(prefix));
  const [stored, setValue] = useState(initial.entry?.value);
  const [dismissed, setDismissed] = useState(0);
  const value = stored ?? (fallback && fallback.revision > dismissed ? fallback : undefined);
  const [error, setError] = useState(initial.error);
  const current = useRef(value);
  useLayoutEffect(() => {
    current.current = value;
  }, [value]);
  const source = useRef(initial.entry);
  const adopted = useRef(false);
  const context = {
    prefix,
    key: `${prefix}:${branch}`,
    source,
    adopted,
    current,
    setValue,
    setError,
    dismissFallback: () => setDismissed(fallback?.revision ?? 0)
  };
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (!current.current?.outcomeUnknown) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);
  return {
    value,
    current,
    error,
    write: (next: RecordingRecovery) => write(context, next),
    clear: () => clear(context),
    adopt: () => {
      adopted.current = true;
    },
    discard: () => {
      clear(context, true);
      const next = read(prefix);
      source.current = next.entry;
      current.current = next.entry?.value;
      setValue(next.entry?.value);
      setError(next.error);
    }
  };
}
function write(context: RecoveryContext, next: RecordingRecovery) {
  const checked = parseRecordingRecovery(next);
  try {
    if (localStorage.getItem(context.key) === null && entries(context.prefix).length >= 8) throw new Error();
    localStorage.setItem(context.key, JSON.stringify({ updatedAt: Date.now(), content: checked }));
  } catch {
    throw new Error('inspection.recorder.storageFailed');
  }
  context.current.current = checked;
  context.setValue(checked);
  context.setError('');
}
function clear(context: RecoveryContext, discardSource = false) {
  try {
    localStorage.removeItem(context.key);
    const source = context.source.current;
    if ((context.adopted.current || discardSource) && source && localStorage.getItem(source.key) === source.raw)
      localStorage.removeItem(source.key);
  } catch {
    throw new Error('inspection.recorder.storageFailed');
  }
  context.adopted.current = false;
  context.dismissFallback();
  context.current.current = undefined;
  context.setValue(undefined);
  context.setError('');
}
function entries(prefix: string) {
  const values: Entry[] = [];
  for (let index = 0; index < localStorage.length; index++) {
    const key = localStorage.key(index);
    if (!key || !key.startsWith(`${prefix}:`)) continue;
    const raw = localStorage.getItem(key);
    if (!raw) continue;
    const branch = parseRecordingRecoveryBranch(JSON.parse(raw));
    values.push({ key, raw, value: branch.content, updatedAt: branch.updatedAt });
  }
  return values.sort((a, b) => b.updatedAt - a.updatedAt);
}
function read(prefix: string): { entry?: Entry; error: string } {
  try {
    const entry = entries(prefix)[0];
    return { ...(entry ? { entry } : {}), error: '' };
  } catch {
    return { error: 'inspection.recorder.storageFailed' };
  }
}
