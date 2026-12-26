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

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { ServiceAssignmentAction } from './service-assignment';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../controller/use-service-assignment', () => ({
  useAssignmentOwner: () => 'workspace-a',
  useServiceAssignment: () => ({
    save: { isPending: false },
    decision: { data: { mode: 'automatic' } },
    selected: 'automatic',
    choices: { options: [] }
  })
}));

afterEach(cleanup);

it('displays an ambiguous observed target as a registration conflict in the assignment dialog', () => {
  const scope = { serviceName: 'checkout', start: 1_000, end: 61_000 };
  render(<ServiceAssignmentAction scope={scope} conflict />);
  fireEvent.click(screen.getByRole('button', { name: 'serviceAssignment.action' }));
  const dialog = within(screen.getByRole('dialog'));
  expect(dialog.getByText('entityRegistration.states.conflict')).toHaveClass('ant-tag-error');
});
