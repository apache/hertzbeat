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

import {
  OperationalCommandBar,
  OperationalFormActions,
  OperationalPage,
  OperationalPageHeader,
  OperationalResultRegion,
  OperationalSection,
  OperationalStatePanel,
  OperationalTableEmptyState
} from './operational-page';
import { OperationalSearchControl } from './operational-search-control';
import layout from './operational-layout.module.css';
import operationalPageStyles from './operational-page.module.css?raw';

describe('OperationalPage', () => {
  afterEach(cleanup);

  it('opts into aligned controls without changing other workspace or form surfaces', () => {
    const { container, rerender } = render(<OperationalPage mode="workspace" alignControls />);
    expect(container.firstChild).toHaveClass(layout.aligned!);
    rerender(<OperationalPage mode="workspace" />);
    expect(container.firstChild).not.toHaveClass(layout.aligned!);
    rerender(<OperationalPage mode="form" />);
    expect(container.firstChild).not.toHaveClass(layout.aligned!);
  });

  it('owns one semantic title, description, action region, and 20px page rhythm hook', () => {
    render(
      <OperationalPage>
        <OperationalPageHeader
          title="Monitors"
          titleId="monitor-heading"
          description="Manage monitor definitions"
          actions={<button type="button">Create</button>}
        />
        <div>Results</div>
      </OperationalPage>
    );

    const page = screen.getByText('Results').closest('[data-hb-operational-page]');
    const heading = screen.getByRole('heading', { level: 2, name: 'Monitors' });
    const header = heading.closest('[data-hb-operational-page-header]');
    expect(page).not.toBeNull();
    expect(heading).toHaveAttribute('id', 'monitor-heading');
    expect(header).toContainElement(screen.getByText('Manage monitor definitions'));
    expect(header?.querySelector('[data-hb-operational-page-actions]')).toContainElement(
      screen.getByRole('button', { name: 'Create' })
    );
  });

  it('does not reserve an action region when a page has no header action', () => {
    render(
      <OperationalPage>
        <OperationalPageHeader title="Monitors" description="Manage monitor definitions" />
      </OperationalPage>
    );

    expect(document.querySelector('[data-hb-operational-page-actions]')).not.toBeInTheDocument();
  });

  it('can align a single command bar without resizing dense controls elsewhere on the page', () => {
    const { container } = render(
      <OperationalPage>
        <OperationalCommandBar primary="Regular" alignControls />
        <OperationalCommandBar primary="Compact" />
      </OperationalPage>
    );
    const bars = container.querySelectorAll('[data-hb-operational-command-bar]');
    expect(container.firstChild).not.toHaveClass(layout.aligned!);
    expect(bars[0]).toHaveClass(layout.aligned!);
    expect(bars[1]).not.toHaveClass(layout.aligned!);
  });

  it('owns the command, result, and section regions used by data-heavy pages', () => {
    render(
      <OperationalPage mode="data">
        <OperationalCommandBar primary={<input aria-label="Search" />} secondary={<button>Refresh</button>} />
        <OperationalResultRegion>
          <OperationalSection title="Recent alerts" description="Newest first" actions={<button>View all</button>}>
            <div>Alert evidence</div>
          </OperationalSection>
        </OperationalResultRegion>
      </OperationalPage>
    );

    expect(document.querySelector('[data-hb-operational-page]')).toHaveAttribute('data-mode', 'data');
    expect(document.querySelector('[data-hb-operational-command-bar]')).toContainElement(
      screen.getByRole('textbox', { name: 'Search' })
    );
    expect(document.querySelector('[data-hb-operational-result-region]')).toContainElement(
      screen.getByText('Alert evidence')
    );
    const section = screen.getByRole('region', { name: 'Recent alerts' });
    expect(section).toHaveTextContent('Newest first');
    expect(section).toContainElement(screen.getByRole('button', { name: 'View all' }));
  });

  it('renders compact semantic states without a decorative empty illustration', () => {
    const view = render(
      <OperationalStatePanel
        kind="no-match"
        title="No monitors match"
        description="Change or clear the filters."
        action={<button>Clear filters</button>}
      />
    );

    const state = screen.getByRole('status', { name: 'No monitors match' });
    expect(state).toHaveAttribute('data-state', 'no-match');
    expect(state).toHaveTextContent('Change or clear the filters.');
    expect(state).toContainElement(screen.getByRole('button', { name: 'Clear filters' }));
    expect(document.querySelector('.ant-empty-image')).not.toBeInTheDocument();

    view.rerender(<OperationalStatePanel kind="error" title="Monitor query failed" />);
    expect(screen.getByRole('alert', { name: 'Monitor query failed' })).toHaveAttribute('data-state', 'error');
  });

  it('lets a containing chart or table own the surface without changing standalone states', () => {
    const state = render(<OperationalStatePanel kind="error" title="Retry reading" presentation="embedded" />);
    expect(screen.getByText('Retry reading').closest('[data-state]')).toHaveAttribute('data-presentation', 'embedded');
    state.rerender(<OperationalStatePanel kind="error" title="Retry reading" />);
    expect(screen.getByText('Retry reading').closest('[data-state]')).toHaveAttribute('data-presentation', 'accent');
  });

  it('uses the same rail-free state geometry for every presentation', () => {
    render(<OperationalStatePanel kind="empty" presentation="quiet" title="No incidents" />);

    const state = screen.getByRole('status', { name: 'No incidents' });
    expect(state).toHaveAttribute('data-presentation', 'quiet');
    expect(operationalPageStyles).toMatch(
      /\.statePanel\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s+max-content;/s
    );
    expect(operationalPageStyles).not.toMatch(/\.statePanel::before\s*\{/s);
    expect(operationalPageStyles).toMatch(
      /\.statePanel\[data-presentation='quiet'\]\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s+max-content;[^}]*border:\s*0;[^}]*background:\s*transparent;/s
    );
  });

  it('owns one low-chrome empty state for data tables', () => {
    render(<OperationalTableEmptyState title="No grouping policies" />);

    const state = screen.getByRole('status', { name: 'No grouping policies' });
    expect(state.closest('[data-hb-operational-table-empty]')).not.toBeNull();
    expect(state).toHaveAttribute('data-state', 'empty');
    expect(state).toHaveAttribute('data-presentation', 'quiet');
  });

  it('keeps form actions in a stable shared footer', () => {
    render(
      <OperationalPage mode="form">
        <OperationalFormActions>
          <button type="submit">Save</button>
          <button type="button">Cancel</button>
        </OperationalFormActions>
      </OperationalPage>
    );

    expect(document.querySelector('[data-hb-operational-page]')).toHaveAttribute('data-mode', 'form');
    const actions = document.querySelector('[data-hb-operational-form-actions]');
    expect(actions).toContainElement(screen.getByRole('button', { name: 'Save' }));
    expect(actions).toContainElement(screen.getByRole('button', { name: 'Cancel' }));
    expect(operationalPageStyles).toMatch(/\.formActions\s*\{[^}]*background:\s*var\(--hb-bg-navigation\);/s);
  });

  it('centers the bounded form workspace inside the available content area', () => {
    expect(operationalPageStyles).toMatch(
      /\.page\[data-mode='form'\]\s*\{[^}]*max-width:\s*840px;[^}]*margin-inline:\s*auto;/s
    );
  });

  it('lets wide result children shrink so their own table scroller and fixed columns stay in the viewport', () => {
    expect(operationalPageStyles).toMatch(/\.resultRegion\s*>\s*\*\s*\{[^}]*min-width:\s*0;/s);
  });

  it('does not surround command bars with decorative horizontal separators', () => {
    expect(operationalPageStyles).toMatch(/\.commandBar\s*\{[^}]*border-block:\s*0;/s);
    expect(operationalPageStyles).not.toMatch(/\.sectionBody\s+\.commandBar\s*\{/s);
  });

  it('caps a single search field without constraining multi-filter toolbars', () => {
    expect(operationalPageStyles).toMatch(
      /\.commandBar\[role='search'\][\s\S]*?\.commandPrimary\s*>[\s\S]*?width:\s*min\(480px,\s*100%\);/
    );
  });

  it.each([undefined, 'default'] as const)('keeps Enter and click working with a %s search action', submitType => {
    const change = vi.fn();
    const submit = vi.fn();
    render(
      <OperationalSearchControl
        ariaLabel="Search boards"
        placeholder="Search boards"
        submitLabel="Query"
        {...(submitType && { submitType })}
        value=""
        onChange={change}
        onSubmit={submit}
      />
    );

    const input = screen.getByRole('textbox', { name: 'Search boards' });
    fireEvent.change(input, { target: { value: 'mysql' } });
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });
    const button = screen.getByRole('button', { name: 'Query' });
    expect(button).toHaveClass(submitType === 'default' ? 'ant-btn-default' : 'ant-btn-primary');
    fireEvent.click(button);

    expect(change).toHaveBeenCalledWith('mysql');
    expect(submit).toHaveBeenCalledTimes(2);
    expect(operationalPageStyles).toMatch(/\.searchControl\s*\{[^}]*width:\s*min\(480px,\s*100%\);/s);
  });
});
