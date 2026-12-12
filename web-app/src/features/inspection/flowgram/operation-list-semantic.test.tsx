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
import { OperationListFields } from './operation-list-fields';
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
afterEach(cleanup);
it('edits ordinary values and semantic names without losing the recorded locator contract', () => {
  const update = vi.fn();
  const operation = { kind: 'input', target: 'Search', value: 'recorded', locator: { kind: 'label', name: 'Search' } };
  render(<OperationListFields data={{ operations: [operation] }} update={update} />);
  fireEvent.change(screen.getByRole('textbox', { name: 'inspection.operationValue' }), { target: { value: 'edited' } });
  expect(update).toHaveBeenLastCalledWith({ operations: [{ ...operation, value: 'edited' }] });
  fireEvent.change(screen.getByRole('textbox', { name: 'inspection.operationTarget' }), {
    target: { value: 'Filter' }
  });
  expect(update).toHaveBeenLastCalledWith({
    operations: [{ ...operation, target: 'Filter', locator: { kind: 'label', name: 'Filter' } }]
  });
});

it('edits a recorded drop destination in Flow without losing either frame path', () => {
  const update = vi.fn();
  const operation = {
    kind: 'dragdrop',
    target: 'Item',
    locator: { kind: 'testId', name: 'Item', frames: [{ kind: 'id', name: 'source' }] },
    destination: { kind: 'id', name: 'Drop zone', frames: [{ kind: 'title', name: 'Checkout' }] }
  };
  render(<OperationListFields data={{ operations: [operation] }} update={update} />);
  fireEvent.change(screen.getByRole('textbox', { name: 'inspection.recorder.fields.destination' }), {
    target: { value: 'Cart' }
  });
  expect(update).toHaveBeenLastCalledWith({
    operations: [{ ...operation, destination: { ...operation.destination, name: 'Cart' } }]
  });
});
