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

import { afterEach, describe, expect, it, vi } from 'vitest';
import { focusTraceInspector } from './explore-trace-inspector-focus';

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function fixture(targetTop: number) {
  document.body.innerHTML = `<div class="ant-drawer-body"><section data-trace-presentation="drawer">
    <div data-trace-detail-context></div><aside tabindex="-1"><header></header></aside>
  </section></div>`;
  const body = document.querySelector<HTMLElement>('.ant-drawer-body')!;
  const context = document.querySelector<HTMLElement>('[data-trace-detail-context]')!;
  const inspector = document.querySelector<HTMLElement>('aside')!;
  const header = inspector.querySelector('header')!;
  vi.spyOn(body, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 50, 900, 650));
  vi.spyOn(context, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 50, 900, 100));
  vi.spyOn(header, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, targetTop, 360, 40));
  vi.spyOn(inspector, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, targetTop - 13, 360, 800));
  const scroll = vi.fn();
  header.scrollIntoView = scroll;
  const focus = vi.spyOn(inspector, 'focus');
  return { inspector, focus, scroll };
}

describe('Trace drawer inspector focus', () => {
  it('focuses a visible inspector without scrolling the tall evidence region', () => {
    const { inspector, focus, scroll } = fixture(200);
    focusTraceInspector(inspector);
    expect(inspector).toHaveFocus();
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(scroll).not.toHaveBeenCalled();
  });

  it.each([100, 720])('reveals only the header when the keyboard target is outside the usable viewport (%s)', top => {
    const { inspector, scroll } = fixture(top);
    focusTraceInspector(inspector);
    expect(inspector).toHaveFocus();
    expect(scroll).toHaveBeenCalledWith({ block: 'nearest' });
  });

  it('does not leave the focus outline under the sticky context when only the title clears it', () => {
    const { inspector, scroll } = fixture(165);
    inspector.style.outlineWidth = '2px';
    inspector.style.outlineOffset = '2px';
    focusTraceInspector(inspector);
    expect(scroll).toHaveBeenCalledWith({ block: 'nearest' });
  });

  it('keeps a newly focused error in view through a drawer reflow, then yields to the reader', () => {
    const { inspector, scroll } = fixture(550);
    const evidence = document.createElement('p');
    evidence.setAttribute('data-span-error-evidence', '');
    inspector.append(evidence);
    const box = vi.spyOn(evidence, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 650, 300, 50));
    let resize!: () => void;
    const disconnect = vi.fn();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          resize = callback;
        }
        observe = vi.fn();
        disconnect = disconnect;
      }
    );
    const dispose = focusTraceInspector(inspector);
    expect(scroll).not.toHaveBeenCalled();
    box.mockReturnValue(new DOMRect(0, 660, 300, 90));
    resize();
    expect(scroll).toHaveBeenCalledWith({ block: 'start' });
    inspector.dispatchEvent(new Event('wheel', { bubbles: true }));
    expect(disconnect).toHaveBeenCalledOnce();
    resize();
    expect(scroll).toHaveBeenCalledOnce();
    dispose?.();
  });

  it('preserves ordinary focus outside the Trace drawer', () => {
    const inspector = document.createElement('aside');
    inspector.tabIndex = -1;
    document.body.append(inspector);
    const focus = vi.spyOn(inspector, 'focus');
    focusTraceInspector(inspector);
    expect(focus).toHaveBeenCalledWith();
    expect(inspector).toHaveFocus();
  });
});
