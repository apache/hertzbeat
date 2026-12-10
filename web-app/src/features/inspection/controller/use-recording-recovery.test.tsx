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
import { act, renderHook, cleanup } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { useRecordingRecovery } from './use-recording-recovery';
afterEach(() => {
  cleanup();
  localStorage.clear();
});
it('keeps independent documents from overwriting or clearing another document recovery branch', () => {
  const first = renderHook(() => useRecordingRecovery('owner', 'recording'));
  const second = renderHook(() => useRecordingRecovery('owner', 'recording'));
  act(() =>
    first.result.current.write({
      revision: 1,
      steps: [{ type: 'tap', target: 'First unsaved edit' }],
      targetNodeId: 'check',
      scope: 'root'
    })
  );
  act(() =>
    second.result.current.write({
      revision: 1,
      steps: [{ type: 'tap', target: 'Second unsaved edit' }],
      targetNodeId: 'check',
      scope: 'root'
    })
  );
  const refresh = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(refresh);
  expect(refresh.defaultPrevented).toBe(false);
  act(() => second.result.current.clear());
  first.unmount();
  second.unmount();
  const restored = renderHook(() => useRecordingRecovery('owner', 'recording'));
  expect(restored.result.current.value?.steps).toEqual([{ type: 'tap', target: 'First unsaved edit' }]);
});

it('offers server-confirmed interrupted capture after refresh when no local branch survived', () => {
  const confirmed = {
    revision: 4,
    steps: [{ type: 'tap' as const, target: 'Confirmed before disconnect' }],
    targetNodeId: 'check',
    scope: 'root',
    outcomeUnknown: true
  };
  const { result } = renderHook(() => useRecordingRecovery('owner', 'recording', confirmed));
  expect(result.current.value).toEqual(confirmed);
  expect(result.current.current.current).toEqual(confirmed);
});

it('offers a newly interrupted server capture in the current document without overwriting local edits', () => {
  const confirmed = {
    revision: 5,
    steps: [{ type: 'tap' as const, target: 'Last confirmed' }],
    targetNodeId: 'check',
    scope: 'root',
    outcomeUnknown: true
  };
  const hook = renderHook(({ fallback }) => useRecordingRecovery('owner', 'recording', fallback), {
    initialProps: { fallback: undefined as typeof confirmed | undefined }
  });
  hook.rerender({ fallback: confirmed });
  expect(hook.result.current.value).toEqual(confirmed);
  act(() =>
    hook.result.current.write({ ...confirmed, outcomeUnknown: false, steps: [{ type: 'tap', target: 'Local edit' }] })
  );
  hook.rerender({ fallback: { ...confirmed, revision: 6 } });
  expect(hook.result.current.value?.steps).toEqual([{ type: 'tap', target: 'Local edit' }]);
  act(() => hook.result.current.clear());
  hook.rerender({ fallback: { ...confirmed, revision: 6 } });
  expect(hook.result.current.value).toBeUndefined();
  hook.rerender({ fallback: { ...confirmed, revision: 7 } });
  expect(hook.result.current.value?.revision).toBe(7);
});
