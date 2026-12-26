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
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { I18nextProvider } from 'react-i18next';
import { i18n, initializeI18n, loadLocale } from '@/core/i18n/i18n';
import { DEFAULT_TRACE_VIEW, type TraceView } from '../model/explore-trace-view';

import { ExploreTraceFacets } from './explore-trace-facets';

beforeAll(async () => {
  await initializeI18n();
  await loadLocale('en-US');
});
afterEach(cleanup);

function fixture(view: TraceView = DEFAULT_TRACE_VIEW) {
  const onChange = vi.fn();
  const edit = vi.fn();
  render(
    <I18nextProvider i18n={i18n}>
      <form
        onSubmit={event => {
          event.preventDefault();
          edit();
        }}
      >
        <input id="explore-min-duration" aria-label="minimum" />
        <input id="explore-trace-status" aria-label="status" />
        <ExploreTraceFacets
          load={{ state: 'ready' }}
          field="serviceName"
          onFieldChange={vi.fn()}
          retry={vi.fn()}
          action={() => ({ disabled: false, selected: false, run: vi.fn() })}
          queryShortcuts
          display={{ view, onChange }}
        />
      </form>
    </I18nextProvider>
  );
  return { onChange, edit };
}
async function open(field: string) {
  fireEvent.click(screen.getByRole('button', { name: i18n.t('explore.logFieldMenu.actions', { field }) }));
  return within(await screen.findByRole('menu'));
}

it('adds an optional current-population column without changing other view settings or draft filters', async () => {
  const { onChange, edit } = fixture();
  const menu = await open('Service');
  fireEvent.click(menu.getByRole('menuitem', { name: /Add as column/ }));
  expect(onChange).toHaveBeenCalledWith({ ...DEFAULT_TRACE_VIEW, columns: [...DEFAULT_TRACE_VIEW.columns, 'service'] });
  expect(edit).not.toHaveBeenCalled();
});
it('offers status as a column only for the span population', async () => {
  const { onChange } = fixture({
    ...DEFAULT_TRACE_VIEW,
    population: 'matched_spans',
    columns: ['traceName', 'httpStatus']
  });
  const menu = await open(i18n.t('exploreTrace.resultTools.httpStatus'));
  fireEvent.click(menu.getByRole('menuitem', { name: /Remove column/ }));
  expect(onChange.mock.calls[0]?.[0].columns).toEqual(['traceName']);
});
it('keeps span-only columns out of matched traces and restores a hidden field without removing its search', async () => {
  const { onChange, edit } = fixture();
  const input = screen.getByRole('searchbox', { name: i18n.t('exploreTrace.searchBar.findFacets') });
  fireEvent.change(input, { target: { value: 'http' } });
  const menu = await open(i18n.t('exploreTrace.resultTools.httpStatus'));
  expect(menu.queryByRole('menuitem', { name: /column/i })).toBeNull();
  fireEvent.click(menu.getByRole('menuitem', { name: /Hide facet/ }));
  expect(screen.queryByRole('button', { name: i18n.t('exploreTrace.resultTools.httpStatus') })).toBeNull();
  expect(input).toHaveFocus();
  fireEvent.click(screen.getByRole('button', { name: i18n.t('exploreTrace.searchBar.restoreFacets', { count: 1 }) }));
  expect(input).toHaveValue('http');
  expect(screen.getByRole('button', { name: i18n.t('exploreTrace.resultTools.httpStatus') })).toBeVisible();
  expect(onChange).not.toHaveBeenCalled();
  expect(edit).not.toHaveBeenCalled();
});
it('groups by the selected facet without changing the result population or querying the draft', async () => {
  const view: TraceView = { ...DEFAULT_TRACE_VIEW, population: 'matched_spans', spanPageSize: 50 };
  const { onChange, edit } = fixture(view);
  const menu = await open(i18n.t('exploreTrace.analytics.fields.operationName'));
  expect(menu.queryByRole('menuitem', { name: /column/i })).toBeNull();
  fireEvent.click(
    menu.getByRole('menuitem', {
      name: new RegExp(
        i18n.t('explore.logFieldMenu.groupBy', { field: i18n.t('exploreTrace.analytics.fields.operationName') })
      )
    })
  );
  expect(onChange).toHaveBeenCalledWith({ ...view, mode: 'groups', groupBy: 'operationName' });
  expect(edit).not.toHaveBeenCalled();
});

it('focuses existing filters without copying them into the finder or submitting the draft', () => {
  const { onChange, edit } = fixture();
  for (const [key, label] of [
    ['httpStatus', 'status'],
    ['spanHeading.duration', 'minimum']
  ] as const) {
    fireEvent.click(screen.getByRole('button', { name: i18n.t('exploreTrace.resultTools.' + key) }));
    expect(screen.getByRole('textbox', { name: label })).toHaveFocus();
  }
  expect(onChange).not.toHaveBeenCalled();
  expect(edit).not.toHaveBeenCalled();
});
it('finds a single field by its canonical name and recovers from a miss', () => {
  fixture();
  const find = screen.getByRole('searchbox', { name: i18n.t('exploreTrace.searchBar.findFacets') });
  fireEvent.change(find, { target: { value: 'operationName' } });
  expect(screen.getByRole('button', { name: i18n.t('exploreTrace.analytics.fields.operationName') })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Service' })).toBeNull();
  fireEvent.change(find, { target: { value: 'no-such-field' } });
  expect(screen.getByRole('status')).toHaveTextContent(i18n.t('exploreTrace.searchBar.noFields'));
  fireEvent.change(find, { target: { value: '' } });
  expect(screen.getByRole('button', { name: 'Service' })).toBeVisible();
});
