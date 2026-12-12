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
import { NodePropertiesHost } from './node-properties-context';
import { NodeProperties } from './node-properties-panel';
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
afterEach(cleanup);
it('edits through the existing form binding outside the scaled canvas and closes on Escape', () => {
  const host = document.createElement('div');
  document.body.append(host);
  const update = vi.fn();
  const close = vi.fn();
  const canvasClick = vi.fn();
  const view = render(
    <div
      onClick={() => {
        canvasClick();
      }}
    >
      <NodePropertiesHost.Provider value={host}>
        <NodeProperties selected close={close}>
          <input
            aria-label="Threshold"
            onChange={event => {
              update(event.target.value);
            }}
          />
        </NodeProperties>
      </NodePropertiesHost.Provider>
    </div>
  );
  const field = screen.getByRole('textbox', { name: 'Threshold' });
  expect(host).toContainElement(field);
  expect(view.container).not.toContainElement(field);
  fireEvent.change(field, { target: { value: '90' } });
  expect(update).toHaveBeenCalledWith('90');
  fireEvent.click(field);
  expect(canvasClick).not.toHaveBeenCalled();
  fireEvent.keyDown(field, { key: 'Escape' });
  expect(close).toHaveBeenCalledOnce();
  view.rerender(
    <NodePropertiesHost.Provider value={host}>
      <NodeProperties selected={false} close={close}>
        <input aria-label="Threshold" />
      </NodeProperties>
    </NodePropertiesHost.Provider>
  );
  expect(host).toBeEmptyDOMElement();
  host.remove();
});
