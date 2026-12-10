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
import { WorkflowMaintenance } from './workflow-maintenance';
import { useWorkflowMaintenance } from '../controller/use-workflow-maintenance';
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }) }));
vi.mock('../controller/use-workflow-maintenance', () => ({ useWorkflowMaintenance: vi.fn() }));
afterEach(cleanup);
it('requires explicit schedule stop and cancelling never confirms deletion', () => {
  const confirm = vi.fn();
  const cancel = vi.fn();
  const setStopSchedule = vi.fn();
  vi.mocked(useWorkflowMaintenance).mockReturnValue({
    busy: false,
    failed: false,
    confirmation: 'workflow',
    reference: '',
    selected: [],
    stopSchedule: false,
    deletionBlocked: true,
    deletionSnapshot: { name: 'Synthetic', runs: 3, versions: 2, checkpoints: 1, scheduleEnabled: true },
    preview: {
      data: { name: 'Synthetic', runs: 3, versions: 2, checkpoints: 1, scheduleEnabled: true },
      isError: false,
      isFetching: false
    },
    confirm,
    cancel,
    setStopSchedule
  } as unknown as ReturnType<typeof useWorkflowMaintenance>);
  render(<WorkflowMaintenance id="synthetic" close={vi.fn()} />);
  expect(screen.getByRole('button', { name: 'common.confirm' })).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox', { name: 'inspection.maintenance.stopSchedule' }));
  expect(setStopSchedule).toHaveBeenCalledWith(true);
  fireEvent.click(screen.getByRole('button', { name: 'common.cancel' }));
  expect(cancel).toHaveBeenCalledOnce();
  expect(confirm).not.toHaveBeenCalled();
});
it('shows invalidation and blocks confirmation instead of displaying a replacement scope', () => {
  vi.mocked(useWorkflowMaintenance).mockReturnValue({
    busy: false,
    confirmation: 'workflow',
    reference: '',
    selected: [],
    confirmationInvalidated: true,
    deletionBlocked: true,
    preview: { isError: false, isFetching: false },
    cancel: vi.fn(),
    confirm: vi.fn()
  } as unknown as ReturnType<typeof useWorkflowMaintenance>);
  render(<WorkflowMaintenance id="synthetic" close={vi.fn()} />);
  expect(screen.getByRole('alert')).toHaveTextContent('inspection.maintenance.confirmationChanged');
  expect(screen.getByRole('button', { name: 'common.confirm' })).toBeDisabled();
  expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
});
