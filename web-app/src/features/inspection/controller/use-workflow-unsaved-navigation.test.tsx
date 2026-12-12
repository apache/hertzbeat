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
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useWorkflowUnsavedNavigation } from './use-workflow-unsaved-navigation';
const f = vi.hoisted(() => ({
  confirm: vi.fn(),
  destroy: vi.fn(),
  proceed: vi.fn(),
  reset: vi.fn(),
  blocker: vi.fn(),
  unload: vi.fn()
}));
vi.mock('antd', () => ({ App: { useApp: () => ({ modal: { confirm: f.confirm } }) } }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('react-router-dom', () => ({ useBlocker: f.blocker, useBeforeUnload: f.unload }));
describe('workflow unsaved navigation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    f.confirm.mockReturnValue({ destroy: f.destroy });
    f.blocker.mockReturnValue({ state: 'unblocked' });
  });
  it('guards leaving and reload without blocking run history in the same editor', () => {
    renderHook(() => useWorkflowUnsavedNavigation(() => true));
    const check = f.blocker.mock.calls[0]![0];
    expect(
      check({ currentLocation: { pathname: '/inspections/a/edit' }, nextLocation: { pathname: '/inspections/a/edit' } })
    ).toBe(false);
    expect(check({ currentLocation: { pathname: '/inspections/a/edit' }, nextLocation: { pathname: '/models' } })).toBe(
      true
    );
    const event = { preventDefault: vi.fn(), returnValue: undefined };
    f.unload.mock.calls[0]![0](event);
    expect(event.preventDefault).toHaveBeenCalled();
  });
  it('uses the project confirmation and preserves the draft on cancel', () => {
    f.blocker.mockReturnValue({ state: 'blocked', proceed: f.proceed, reset: f.reset });
    const result = renderHook(() => useWorkflowUnsavedNavigation(() => true));
    const options = f.confirm.mock.calls[0]![0];
    expect(options.title).toBe('common.unsavedChangesConfirm');
    options.onCancel();
    expect(f.reset).toHaveBeenCalled();
    expect(f.proceed).not.toHaveBeenCalled();
    result.unmount();
    expect(f.destroy).toHaveBeenCalled();
  });
});
