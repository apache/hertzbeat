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
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { WorkflowScheduleAuthorizationDialog } from './workflow-schedule-authorization-dialog';
import type { WorkflowScheduleAuthorizationView } from '../model/workflow-schedule-authorization';
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { value?: number }) => (options?.value === undefined ? key : `${key}:${options.value}`)
  })
}));
afterEach(cleanup);
it('shows the exact fixed workflow and subscription summary and requires explicit selection', () => {
  const state: WorkflowScheduleAuthorizationView = {
    checked: false,
    select: vi.fn(),
    confirm: vi.fn(),
    cancel: vi.fn(),
    input: {
      name: 'Daily inspection',
      workflowRef: 'workflow:fixed@4',
      intervalMs: 60000,
      timeoutMs: 30000,
      preview: {
        required: true,
        fingerprint: 'a'.repeat(64),
        workflowRef: 'workflow:fixed@4',
        configVersion: 3,
        profiles: [
          {
            revisionId: 'profile@2',
            name: 'Subscription',
            model: 'fixture-model',
            connectionId: 'connection-1',
            connectionLabel: 'synthetic@example.test'
          }
        ]
      }
    }
  };
  const { rerender } = render(<WorkflowScheduleAuthorizationDialog state={state} />);
  for (const value of [
    'Daily inspection',
    'workflow:fixed@4',
    'Subscription · profile@2',
    'fixture-model',
    'synthetic@example.test · connection-1',
    'inspection.schedule.authorization.seconds:60',
    'inspection.schedule.authorization.seconds:30',
    'inspection.schedule.authorization.quotaHint',
    'inspection.schedule.authorization.unattendedHint'
  ])
    expect(screen.getByText(value)).toBeInTheDocument();
  expect(screen.getByRole('checkbox')).not.toBeChecked();
  expect(screen.getByRole('button', { name: 'inspection.schedule.authorization.confirm' })).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox'));
  expect(state.select).toHaveBeenCalledWith(true);
  expect(state.confirm).not.toHaveBeenCalled();
  rerender(<WorkflowScheduleAuthorizationDialog state={{ ...state, checked: true }} />);
  fireEvent.click(screen.getByRole('button', { name: 'inspection.schedule.authorization.confirm' }));
  expect(state.confirm).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('button', { name: 'common.cancel' }));
  expect(state.cancel).toHaveBeenCalledOnce();
});
