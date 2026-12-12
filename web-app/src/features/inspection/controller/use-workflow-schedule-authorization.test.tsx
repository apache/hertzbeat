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
import { useState, type PropsWithChildren } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { SessionContext, type SessionState } from '@/core/auth/session-context';
import { useWorkflowScheduleAuthorization } from './use-workflow-schedule-authorization';
import type { WorkflowScheduleAuthorizationInput } from '../model/workflow-schedule-authorization';
const input: WorkflowScheduleAuthorizationInput = {
  name: 'Daily inspection',
  workflowRef: 'workflow:fixture@3',
  intervalMs: 60000,
  timeoutMs: 30000,
  preview: {
    required: true,
    fingerprint: 'a'.repeat(64),
    workflowRef: 'workflow:fixture@3',
    configVersion: 2,
    profiles: [
      {
        revisionId: 'profile@1',
        name: 'Subscription profile',
        model: 'fixture-model',
        connectionId: 'connection-1',
        connectionLabel: 'synthetic@example.test'
      }
    ]
  }
};
const initial: SessionState = {
  session: { authenticated: true, username: 'alice', workspaceId: 'one', roles: ['ADMIN'], expiresAt: null },
  loading: false,
  retry: vi.fn()
};
function setup() {
  let change!: (value: SessionState) => void;
  function Wrapper({ children }: PropsWithChildren) {
    const [value, setValue] = useState(initial);
    change = setValue;
    return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
  }
  return {
    ...renderHook(useWorkflowScheduleAuthorization, { wrapper: Wrapper }),
    change: (value: SessionState) => change(value)
  };
}
afterEach(cleanup);
it('starts unchecked, cannot confirm unchecked, and cancels without approval', async () => {
  const { result } = setup();
  let pending!: Promise<boolean>;
  act(() => {
    pending = result.current.confirm(input);
  });
  expect(result.current.view.checked).toBe(false);
  act(() => result.current.view.confirm());
  expect(result.current.view.input).toEqual(input);
  act(() => result.current.view.cancel());
  await expect(pending).resolves.toBe(false);
});
it('approves an immutable snapshot only once and rejects concurrent requests', async () => {
  const { result } = setup();
  let first!: Promise<boolean>, second!: Promise<boolean>;
  const mutable = structuredClone(input);
  act(() => {
    first = result.current.confirm(mutable);
    second = result.current.confirm(input);
  });
  mutable.name = 'Changed';
  expect(result.current.view.input?.name).toBe(input.name);
  await expect(second).resolves.toBe(false);
  act(() => result.current.view.select(true));
  const old = result.current.view;
  act(() => {
    old.confirm();
    old.confirm();
  });
  await expect(first).resolves.toBe(true);
  expect(result.current.view.input).toBeUndefined();
  let next!: Promise<boolean>;
  act(() => {
    next = result.current.confirm(input);
    old.confirm();
  });
  expect(result.current.view.checked).toBe(false);
  act(() => result.current.view.cancel());
  await expect(next).resolves.toBe(false);
});
it('cancels on verified owner identity changes and refuses stale callbacks', async () => {
  const { result, change } = setup();
  let pending!: Promise<boolean>;
  act(() => {
    pending = result.current.confirm(input);
  });
  act(() => result.current.view.select(true));
  const old = result.current.view;
  act(() => change({ ...initial, session: { ...initial.session!, username: 'bob' } }));
  await expect(pending).resolves.toBe(false);
  expect(result.current.view.input).toBeUndefined();
  act(() => old.confirm());
});
it('cancels on unmount and refuses loading or non-admin owners', async () => {
  const { result, change, unmount } = setup();
  let pending!: Promise<boolean>;
  act(() => change({ ...initial, loading: true }));
  await expect(result.current.confirm(input)).resolves.toBe(false);
  act(() => change({ ...initial, session: { ...initial.session!, roles: ['USER'] } }));
  await expect(result.current.confirm(input)).resolves.toBe(false);
  act(() => change(initial));
  act(() => {
    pending = result.current.confirm(input);
  });
  unmount();
  await expect(pending).resolves.toBe(false);
});
it('refuses an otherwise checked review when its caller snapshot is no longer current', async () => {
  const { result } = setup();
  let current = true;
  let pending!: Promise<boolean>;
  act(() => {
    pending = result.current.confirm(input, () => current);
  });
  act(() => result.current.view.select(true));
  current = false;
  act(() => result.current.view.confirm());
  await expect(pending).resolves.toBe(false);
});

it('clears a checked consent on logout', async () => {
  const { result, change } = setup();
  let pending!: Promise<boolean>;
  act(() => {
    pending = result.current.confirm(input);
  });
  act(() => result.current.view.select(true));
  act(() => change({ ...initial, session: undefined, loading: false }));
  await expect(pending).resolves.toBe(false);
  await expect(result.current.confirm(input)).resolves.toBe(false);
});
it('an immediate uncheck defeats a previously captured confirm callback', async () => {
  const { result } = setup();
  let pending!: Promise<boolean>;
  act(() => {
    pending = result.current.confirm(input);
  });
  act(() => result.current.view.select(true));
  const old = result.current.view;
  act(() => {
    old.select(false);
    old.confirm();
  });
  expect(result.current.view.input).toEqual(input);
  act(() => result.current.view.cancel());
  await expect(pending).resolves.toBe(false);
});
