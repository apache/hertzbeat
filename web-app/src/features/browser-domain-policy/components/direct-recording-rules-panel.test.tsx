/*
 * Licensed to the Apache Software Foundation (ASF) under one
 * or more contributor license agreements.  See the NOTICE file
 * distributed with this work for additional information
 * regarding copyright ownership.  The ASF licenses this file
 * to you under the Apache License, Version 2.0 (the
 * "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *   http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing,
 * software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied.  See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */

import { fireEvent, render, screen, cleanup } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { DirectRecordingRulesPanel } from './direct-recording-rules-panel';
import type { DirectRecordingRulesView } from '../model/direct-recording-rules';
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key })
}));
const entry = {
  ruleId: 'a'.repeat(64),
  origin: 'https://login.example:443',
  kind: 'DOCUMENT' as const,
  decision: 'DENY' as const,
  addresses: [],
  executorZone: 'main-default-collector',
  policyRevision: '7',
  environmentId: 'b'.repeat(64)
};
function view(extra: Partial<DirectRecordingRulesView> = {}): DirectRecordingRulesView {
  return {
    origin: 'https://app.example:443',
    opened: true,
    open: vi.fn(),
    refresh: vi.fn(),
    kind: 'ready',
    entries: [entry],
    busy: false,
    error: undefined,
    revoke: vi.fn(),
    ...extra
  };
}
it('shows precise remembered denial and permits removal without an active browser', () => {
  const state = view();
  render(<DirectRecordingRulesPanel state={state} />);
  expect(screen.getByText(entry.origin)).toBeTruthy();
  expect(screen.getByText('browserDomain.directRules.deny')).toBeTruthy();
  fireEvent.click(screen.getByText('browserDomain.directRules.revoke'));
  expect(state.revoke).toHaveBeenCalledWith(entry);
});
it('does not display old decisions during new-scope loading and disables concurrent revocation', () => {
  const { rerender } = render(<DirectRecordingRulesPanel state={view({ kind: 'loading', entries: [] })} />);
  expect(screen.queryByText(entry.origin)).toBeNull();
  rerender(<DirectRecordingRulesPanel state={view({ busy: true })} />);
  expect(screen.getByText('browserDomain.directRules.revoke').closest('button')).toBeDisabled();
});
afterEach(cleanup);
