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
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useRecordingCredentialDialog } from './use-recording-credential-dialog';
vi.mock('@/features/credentials', () => ({
  credentialBindingFor: () => 'synthetic-grant',
  matchingCredentialOrigin: () => true,
  useCredentials: () => ({ query: { data: { items: [{ reference: 'synthetic-a' }, { reference: 'synthetic-b' }] } } }),
  useCredentialTargets: () => ({ authorize: vi.fn() })
}));
afterEach(cleanup);
const input = { loginMode: 'ai' as const, readyText: 'Synthetic dashboard' };
it('clears an association failure when choosing another credential', async () => {
  const save = vi.fn().mockRejectedValue(new Error('CREDENTIAL_REVOKED'));
  const hook = renderHook(() => useRecordingCredentialDialog('https://synthetic.invalid', save, false));
  act(() => hook.result.current.select('synthetic-a'));
  await act(() => hook.result.current.submit(input));
  expect(hook.result.current.error).toBe('credentials.errors.CREDENTIAL_REVOKED');
  act(() => hook.result.current.select('synthetic-b'));
  expect(hook.result.current.error).toBeUndefined();
});
it('ignores a late rejected submission after selection changes and after remount', async () => {
  let reject!: (error: Error) => void;
  const save = vi.fn(
    () =>
      new Promise<void>((_, fail) => {
        reject = fail;
      })
  );
  const hook = renderHook(() => useRecordingCredentialDialog('https://synthetic.invalid', save, false));
  act(() => hook.result.current.select('synthetic-a'));
  let pending!: Promise<void>;
  act(() => {
    pending = hook.result.current.submit(input);
  });
  act(() => hook.result.current.select('synthetic-b'));
  await act(async () => {
    reject(new Error('CREDENTIAL_REVOKED'));
    await pending;
  });
  expect(hook.result.current.error).toBeUndefined();
  hook.unmount();
  const reopened = renderHook(() => useRecordingCredentialDialog('https://synthetic.invalid', save, false));
  expect(reopened.result.current.reference).toBe('');
  expect(reopened.result.current.error).toBeUndefined();
});

it('does not deliver an old submission failure into a reopened dialog', async () => {
  let reject!: (error: Error) => void;
  const save = vi.fn(
    () =>
      new Promise<void>((_, fail) => {
        reject = fail;
      })
  );
  const old = renderHook(() => useRecordingCredentialDialog('https://synthetic.invalid', save, false));
  act(() => old.result.current.select('synthetic-a'));
  let pending!: Promise<void>;
  act(() => {
    pending = old.result.current.submit(input);
  });
  old.unmount();
  const reopened = renderHook(() => useRecordingCredentialDialog('https://synthetic.invalid', save, false));
  act(() => reopened.result.current.select('synthetic-b'));
  await act(async () => {
    reject(new Error('CREDENTIAL_REVOKED'));
    await pending;
  });
  expect(reopened.result.current.error).toBeUndefined();
  expect(reopened.result.current.reference).toBe('synthetic-b');
});
