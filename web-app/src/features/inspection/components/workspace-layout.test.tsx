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
import { WorkspaceLayout } from './workspace-layout';
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
afterEach(cleanup);
it('switches narrow workspace views without discarding request or canvas inputs', () => {
  const openRequest = vi.fn();
  render(
    <WorkspaceLayout request={<input aria-label="Request" />} requestOpen openRequest={openRequest}>
      <input aria-label="Canvas field" />
    </WorkspaceLayout>
  );
  fireEvent.change(screen.getByLabelText('Request'), { target: { value: 'Keep this instruction' } });
  fireEvent.click(screen.getByRole('button', { name: 'inspection.workspace.flow' }));
  fireEvent.change(screen.getByLabelText('Canvas field'), { target: { value: '90' } });
  fireEvent.click(screen.getByRole('button', { name: 'inspection.workspace.request' }));
  expect(openRequest).toHaveBeenCalledOnce();
  expect(screen.getByLabelText('Request')).toHaveValue('Keep this instruction');
  expect(screen.getByLabelText('Canvas field')).toHaveValue('90');
});
