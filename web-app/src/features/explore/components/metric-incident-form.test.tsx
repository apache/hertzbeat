/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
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
import { MetricIncidentForm } from './metric-incident-form';
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
afterEach(cleanup);
it('requires a title and explicit severity and leaves cancel write-free', () => {
  const confirm = vi.fn(),
    cancel = vi.fn();
  render(
    <MetricIncidentForm
      caption="Requests"
      range="12:00–12:10 UTC"
      pending={false}
      onCancel={cancel}
      onConfirm={confirm}
    />
  );
  const form = within(screen.getByRole('dialog'));
  const submit = form.getByRole('button', { name: 'incident.declare' });
  expect(submit).toBeDisabled();
  fireEvent.change(form.getByRole('textbox', { name: 'incident.name' }), { target: { value: 'Orders' } });
  expect(submit).toBeDisabled();
  fireEvent.click(form.getByRole('button', { name: 'common.cancel' }));
  expect(cancel).toHaveBeenCalledOnce();
  expect(confirm).not.toHaveBeenCalled();
});
