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

// @vitest-environment jsdom

import { undo, undoDepth } from '@codemirror/commands';
import { EditorView } from '@codemirror/view';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { RuntimeThemeContext } from '@/core/runtime-theme-context';
import type { RuntimeTheme } from '@/core/runtime-preferences';

import { YamlDiffEditor, YamlEditor } from './yaml-editor';

describe('YAML editors', () => {
  afterEach(cleanup);

  it.each(['single', 'merge'])('keeps %s draft undo, selection and view during validation and theme changes', kind => {
    const onChange = vi.fn();
    const editor = (value: string, readOnly: boolean, theme: RuntimeTheme, label: string) => (
      <RuntimeThemeContext.Provider value={{ theme, setTheme: vi.fn() }}>
        {kind === 'single' ? (
          <YamlEditor ariaLabel={label} value={value} readOnly={readOnly} onChange={onChange} />
        ) : (
          <YamlDiffEditor
            originalAriaLabel="Original"
            originalValue="original"
            modifiedAriaLabel={label}
            modifiedValue={value}
            readOnly={readOnly}
            onChange={onChange}
          />
        )}
      </RuntimeThemeContext.Provider>
    );
    const node = (name: string) => EditorView.findFromDOM(screen.getByRole('textbox', { name }))!;
    const { rerender } = render(editor('app: ', false, 'default', 'Definition'));
    const before = node('Definition');
    act(() => before.dispatch({ changes: { from: 5, insert: 'mysql' }, selection: { anchor: 10 } }));
    expect(onChange).toHaveBeenLastCalledWith('app: mysql');
    rerender(editor('app: mysql', true, 'default', 'Definition'));
    const locked = node('Definition');
    expect(locked.state.readOnly).toBe(true);
    expect(locked.contentDOM.isContentEditable).not.toBe(true);
    expect(locked.state.doc.toString()).toBe('app: mysql');
    expect(undoDepth(locked.state)).toBe(1);
    expect(locked).toBe(before);
    expect(undo(locked)).toBe(false);
    rerender(editor('app: mysql', false, 'dark', 'Draft'));
    const resumed = node('Draft');
    expect(resumed).toBe(before);
    expect(resumed.state.readOnly).toBe(false);
    expect(resumed.state.facet(EditorView.darkTheme)).toBe(true);
    expect(resumed.state.selection.main.head).toBe(10);
    expect(onChange).toHaveBeenCalledOnce();
    act(() => {
      expect(undo(resumed)).toBe(true);
    });
    expect(onChange).toHaveBeenLastCalledWith('app: ');
    if (kind === 'merge') {
      const original = node('Original');
      expect(original.state.readOnly).toBe(true);
      expect(original.state.doc.toString()).toBe('original');
      expect(original.state.facet(EditorView.darkTheme)).toBe(true);
    }
  });

  it('uses one native merge view for aligned comparison and draft editing', () => {
    const onChange = vi.fn();
    renderWithTheme(
      'default',
      <YamlDiffEditor
        originalAriaLabel="Current version"
        modifiedAriaLabel="Draft YAML"
        originalValue="app: mysql"
        modifiedValue={'app: mysql\nname: draft'}
        onChange={onChange}
      />
    );

    const host = document.querySelector('[data-hb-yaml-editor="codemirror-merge"]');
    expect(host).toContainElement(document.querySelector('.cm-mergeView'));
    expect(document.querySelectorAll('.cm-mergeView')).toHaveLength(1);
    expect(screen.getByRole('textbox', { name: 'Current version' })).toHaveAttribute('contenteditable', 'false');
    const draft = screen.getByRole('textbox', { name: 'Draft YAML' });
    expect(draft).toHaveAttribute('contenteditable', 'true');

    const draftView = EditorView.findFromDOM(draft)!;
    act(() => draftView.dispatch({ changes: { from: draftView.state.doc.length, insert: '\nname: changed' } }));
    expect(onChange).toHaveBeenLastCalledWith('app: mysql\nname: draft\nname: changed');
  });

  it('keeps single-document create mode in the same adapter', () => {
    renderWithTheme('dark', <YamlEditor ariaLabel="Draft YAML" value="app: mysql" readOnly />);

    expect(document.querySelector('[data-hb-yaml-editor="codemirror"]')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Draft YAML' })).toHaveAttribute('contenteditable', 'false');
  });
  it.each(['single', 'merge'] as const)(
    'retains the latest %s draft while validation locks and unlocks an unchanged value',
    kind => {
      const onChange = vi.fn();
      const editor = (value: string, readOnly: boolean) => (
        <RuntimeThemeContext.Provider value={{ theme: 'default', setTheme: vi.fn() }}>
          {kind === 'single' ? (
            <YamlEditor ariaLabel="Draft YAML" value={value} readOnly={readOnly} onChange={onChange} />
          ) : (
            <YamlDiffEditor
              originalAriaLabel="Current version"
              modifiedAriaLabel="Draft YAML"
              originalValue="app: mysql"
              modifiedValue={value}
              readOnly={readOnly}
              onChange={onChange}
            />
          )}
        </RuntimeThemeContext.Provider>
      );
      const view = render(editor('', false));
      view.rerender(editor('app: [', false));
      view.rerender(editor('app: [', true));
      expect(screen.getByRole('textbox', { name: 'Draft YAML' })).toHaveTextContent('app: [');
      view.rerender(editor('app: [', false));
      expect(screen.getByRole('textbox', { name: 'Draft YAML' })).toHaveTextContent('app: [');
      expect(onChange).not.toHaveBeenCalled();
    }
  );
});

function renderWithTheme(theme: RuntimeTheme, editor: React.ReactNode) {
  return render(
    <RuntimeThemeContext.Provider value={{ theme, setTheme: vi.fn() }}>{editor}</RuntimeThemeContext.Provider>
  );
}
