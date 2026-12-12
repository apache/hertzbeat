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
import 'reflect-metadata';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChildBindingFields } from './child-workflow-field';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
afterEach(cleanup);

describe('inline child parameter editor', () => {
  it('binds a required child input to a parent variable without copying its value', () => {
    const update = vi.fn();
    render(
      <ChildBindingFields
        data={{}}
        update={update}
        variables={['summary']}
        inputs={[{ name: 'heading', type: 'string', required: true }]}
      />
    );
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'heading' }));
    fireEvent.click(screen.getByText('summary'));
    expect(update).toHaveBeenCalledWith({ inputBindings: { heading: ['start', 'summary'] } });
  });
  it('shows unsupported input types and unavailable bindings without silently replacing them', () => {
    const update = vi.fn();
    render(
      <ChildBindingFields
        data={{ inputBindings: { count: ['start', 'removed'] } }}
        update={update}
        variables={[]}
        inputs={[{ name: 'count', type: 'integer', required: true }]}
      />
    );
    expect(screen.getByRole('combobox', { name: 'count' })).toBeDisabled();
    expect(screen.getByText('inspection.workflow.bindingTypeUnsupported')).toBeInTheDocument();
    expect(update).not.toHaveBeenCalled();
  });
  it('distinguishes a release with no public inputs from an unavailable schema', () => {
    render(<ChildBindingFields data={{}} update={vi.fn()} variables={[]} inputs={[]} />);
    expect(screen.getByText('inspection.workflow.noPublicInputs')).toBeInTheDocument();
  });
});
