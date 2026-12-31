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
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { i18n, initializeI18n, loadLocale } from '@/core/i18n/i18n';
import { encodeTraceOperation, TRACE_OPERATION_EMPTY } from '../model/explore-trace-operation';
import { draftFromQuery } from '../model/explore-submission-model';
import type { TraceExploreSubmissionDraft } from '../model/explore-submission-types';
import { TraceFacetGroups } from './explore-trace-facet-groups';
const scope = { signal: 'traces' as const, timeRange: 'last-30m' as const };
beforeAll(async () => {
  await initializeI18n();
  await loadLocale('en-US');
});
afterEach(cleanup);
it('shows explicit group mode and all current values with separate remove and clear actions', () => {
  const onChange = vi.fn(),
    onModeChange = vi.fn();
  const draft = {
    ...draftFromQuery(scope),
    resourceFilter: 'service.name IN ("a", "b")',
    attributeFilter: 'span.name NOT IN ("GET /a")'
  } as TraceExploreSubmissionDraft;
  render(
    <I18nextProvider i18n={i18n}>
      <TraceFacetGroups
        draft={draft}
        scope={scope}
        field="serviceName"
        mode="include"
        onModeChange={onModeChange}
        onChange={onChange}
        enabled
      />
    </I18nextProvider>
  );
  expect(screen.getByRole('combobox', { name: 'Facet match mode' })).toBeEnabled();
  expect(screen.getByText('a')).toBeVisible();
  expect(screen.getByText('b')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Remove Service value a' }));
  expect(onChange).toHaveBeenLastCalledWith({ field: 'resourceFilter', value: 'service.name IN ("b")' });
  fireEvent.click(screen.getByRole('button', { name: 'Clear Operation group' }));
  expect(onChange).toHaveBeenLastCalledWith({ field: 'attributeFilter', value: '' });
  expect(screen.getByText(/Missing values remain included/)).toBeVisible();
  const semantics = screen.getByText('Filter semantics').closest('details')!;
  expect(semantics).not.toHaveAttribute('open');
  semantics.setAttribute('open', '');
  expect(screen.getByText(/Other spans in the same trace can still match/)).toBeVisible();
  expect(screen.getByText('Filters change the draft; run Query to apply.')).toBeVisible();
});
it('explains protected raw and fixed scope instead of silently clearing them', () => {
  const onChange = vi.fn(),
    d = { ...draftFromQuery(scope), resourceFilter: 'service.name=a OR service.name=b' } as TraceExploreSubmissionDraft;
  const props = {
    draft: d,
    scope,
    field: 'serviceName' as const,
    mode: 'include' as const,
    onModeChange: vi.fn(),
    onChange,
    enabled: true
  };
  const r = render(
    <I18nextProvider i18n={i18n}>
      <TraceFacetGroups {...props} />
    </I18nextProvider>
  );
  expect(screen.getByRole('combobox', { name: 'Facet match mode' })).toBeDisabled();
  expect(screen.getByText(/Advanced filter is preserved/)).toBeVisible();
  r.rerender(
    <I18nextProvider i18n={i18n}>
      <TraceFacetGroups {...props} scope={{ ...scope, serviceName: 'fixed' }} />
    </I18nextProvider>
  );
  expect(screen.getByRole('combobox', { name: 'Facet match mode' })).toBeDisabled();
  expect(screen.getByText(/Fixed context is preserved/)).toBeVisible();
  expect(onChange).not.toHaveBeenCalled();
});

it('keeps environment changes available when the service is fixed', () => {
  const fixed = { ...scope, serviceName: 'HertzBeat' };
  const draft = {
    ...draftFromQuery(fixed),
    resourceFilter: 'deployment.environment.name IN ("prod")'
  } as TraceExploreSubmissionDraft;
  const onChange = vi.fn();
  render(
    <I18nextProvider i18n={i18n}>
      <TraceFacetGroups
        draft={draft}
        scope={fixed}
        field="environment"
        mode="include"
        enabled
        onModeChange={vi.fn()}
        onChange={onChange}
      />
    </I18nextProvider>
  );
  expect(screen.getByRole('combobox', { name: 'Facet match mode' })).toBeEnabled();
  fireEvent.click(screen.getByRole('button', { name: 'Clear Environment group' }));
  expect(onChange).toHaveBeenCalledWith({ field: 'resourceFilter', value: '' });
});
it.each([
  { field: 'serviceName' as const, scope: { ...scope, entityId: 'entity' }, enabled: true },
  { field: 'environment' as const, scope: { ...scope, entityId: 'entity' }, enabled: true },
  { field: 'operationName' as const, scope: { ...scope, query: 'GET /checkout' }, enabled: true },
  { field: 'serviceName' as const, scope, enabled: false }
])('disables unavailable mode changes for $field', entry => {
  const onChange = vi.fn();
  const draft = draftFromQuery(entry.scope) as TraceExploreSubmissionDraft;
  render(
    <I18nextProvider i18n={i18n}>
      <TraceFacetGroups {...entry} draft={draft} mode="include" onModeChange={vi.fn()} onChange={onChange} />
    </I18nextProvider>
  );
  expect(screen.getByRole('combobox', { name: 'Facet match mode' })).toBeDisabled();
  expect(onChange).not.toHaveBeenCalled();
});

it('clears the exact operation set without rewriting quoted names or the independent text filter', () => {
  const value = ' A" ';
  const traceOperation = encodeTraceOperation({
    contract: 'trace-operation-set/v1',
    operationSet: { match: 'include', values: [value] }
  });
  const query = { ...scope, traceOperation, query: 'GET /checkout', attributeFilter: 'http.method = GET' };
  const draft = draftFromQuery(query);
  if (draft.signal !== 'traces') throw new Error('Expected trace operation');
  const onChange = vi.fn();
  render(
    <I18nextProvider i18n={i18n}>
      <TraceFacetGroups
        scope={query}
        field="operationName"
        enabled
        draft={draft}
        mode="include"
        onModeChange={vi.fn()}
        onChange={onChange}
      />
    </I18nextProvider>
  );
  expect(screen.getByRole('combobox', { name: 'Facet match mode' })).toBeEnabled();
  fireEvent.click(screen.getByText('Filter semantics'));
  expect(screen.getByText(/span_name.*span\.name/)).toBeVisible();
  expect(screen.queryByText(/Run Query to activate/)).not.toBeInTheDocument();
  expect(screen.getByTitle(value, { normalizer: text => text })).toHaveAttribute('title', value);
  fireEvent.click(screen.getByRole('button', { name: 'Clear Operation group' }));
  expect(onChange).toHaveBeenCalledExactlyOnceWith({ field: 'traceOperation', value: TRACE_OPERATION_EMPTY });
});

it('lets an editable operation group switch from inclusion to exclusion without a fixed operation', async () => {
  const onChange = vi.fn();
  const draft = {
    ...draftFromQuery(scope),
    attributeFilter: 'span.name IN ("GET /checkout")'
  } as TraceExploreSubmissionDraft;
  render(
    <I18nextProvider i18n={i18n}>
      <TraceFacetGroups
        scope={scope}
        field="operationName"
        enabled
        draft={draft}
        mode="include"
        onModeChange={vi.fn()}
        onChange={onChange}
      />
    </I18nextProvider>
  );
  fireEvent.click(screen.getByText('Filter semantics'));
  expect(screen.getByText(/Run Query to activate/)).toBeVisible();
  expect(screen.queryByText(/Operation names match/)).not.toBeInTheDocument();
  const mode = screen.getByRole('combobox', { name: 'Facet match mode' });
  expect(mode).toBeEnabled();
  fireEvent.mouseDown(mode);
  fireEvent.click(await screen.findByText(i18n.t('exploreTrace.facets.exclude')));
  expect(onChange).toHaveBeenCalledWith({ field: 'attributeFilter', value: 'span.name NOT IN ("GET /checkout")' });
});
