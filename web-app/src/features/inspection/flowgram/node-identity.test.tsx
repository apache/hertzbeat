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
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InspectionNodeIcon } from './node-identity';
import { RuntimeNode } from './runtime-node';
import { InspectionRunContext } from './inspection-run-context';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-US' } })
}));
afterEach(cleanup);

describe('canvas node presentation', () => {
  it('gives each material a source-backed identity without hardcoded UI labels', () => {
    const view = render(<InspectionNodeIcon type="mail" />);
    expect(view.container.querySelector('[data-node-kind="mail"]')).toBeInTheDocument();
    expect(view.container.querySelector('[aria-hidden="true"]')).toBeInTheDocument();
  });

  it('keeps runtime identity and the persisted state without changing node selection', () => {
    const select = vi.fn();
    render(
      <InspectionRunContext.Provider
        value={{ nodes: new Map([['check', { nodeId: 'check', state: 'FAILED', durationMs: 1234 }]]), select }}
      >
        <RuntimeNode id="check" type="naturalCheck" title="Account assertion" />
      </InspectionRunContext.Provider>
    );
    const button = screen.getByRole('button');
    expect(button).toHaveAttribute('data-state', 'FAILED');
    expect(screen.getByText('Account assertion')).toBeInTheDocument();
    expect(screen.getByText('inspection.node.naturalCheck')).toBeInTheDocument();
    fireEvent.click(button);
    expect(select).toHaveBeenCalledWith('check');
  });

  it('never turns an unrecorded runtime node into success', () => {
    render(
      <InspectionRunContext.Provider value={{ nodes: new Map(), select: vi.fn() }}>
        <RuntimeNode id="report" type="report" title="Report" />
      </InspectionRunContext.Provider>
    );
    expect(screen.getByRole('button')).toHaveAttribute('data-state', 'NOT_RECORDED');
  });
});
