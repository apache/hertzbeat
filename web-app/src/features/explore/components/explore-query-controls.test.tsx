/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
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
import type { TFunction } from 'i18next';
import { afterEach, expect, it, vi } from 'vitest';
import { draftFromQuery } from '../model/explore-submission-model';
import { EMPTY_TRACE_STRUCTURE_DRAFT } from '../model/explore-trace-structure';
import { ExploreQueryControls } from './explore-query-controls';

const t = ((key: string) => key) as TFunction;
const query = { signal: 'traces' as const, timeRange: 'last-30m' as const };
const base = {
  query,
  draft: draftFromQuery(query),
  t,
  updateScope: vi.fn(),
  time: null,
  mode: 'builder' as const,
  lossless: true,
  changeMode: vi.fn(),
  actions: <button type="submit">Query</button>
};
afterEach(cleanup);

it('keeps literal operation search and the Query action in the Trace composer', () => {
  const updateField = vi.fn();
  render(<ExploreQueryControls {...base} updateField={updateField} />);
  expect(screen.getAllByRole('radio', { name: 'exploreTrace.structure.spans' })).toHaveLength(1);
  fireEvent.change(screen.getByRole('textbox', { name: 'explore.queryLabels.traces' }), {
    target: { value: ' POST /checkout "quoted" ' }
  });
  expect(updateField).toHaveBeenCalledWith({ field: 'query', value: ' POST /checkout "quoted" ' });
  expect(screen.getByRole('button', { name: 'Query' })).toHaveAttribute('type', 'submit');
});

it('keeps Span Structure authoring explicit and hides the incompatible simple search', () => {
  const updateField = vi.fn();
  const view = render(<ExploreQueryControls {...base} updateField={updateField} />);
  fireEvent.click(screen.getByRole('radio', { name: 'exploreTrace.structure.mode' }));
  expect(updateField).toHaveBeenCalledWith({
    field: 'traceStructure',
    value: JSON.stringify(EMPTY_TRACE_STRUCTURE_DRAFT)
  });
  const draft = draftFromQuery(query);
  if (draft.signal !== 'traces') throw new Error('Expected Trace draft');
  view.rerender(
    <ExploreQueryControls
      {...base}
      draft={{ ...draft, traceStructure: JSON.stringify(EMPTY_TRACE_STRUCTURE_DRAFT) }}
      updateField={updateField}
    />
  );
  expect(screen.queryByRole('textbox', { name: 'explore.queryLabels.traces' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Query' })).toBeVisible();
  fireEvent.click(screen.getByRole('radio', { name: 'exploreTrace.structure.spans' }));
  expect(updateField).toHaveBeenLastCalledWith({ field: 'traceStructure', value: undefined });
});

it.each(['entityId', 'monitorId', 'intakeProfileId', 'collectorId'] as const)(
  'retains the existing Structure restriction for %s scope',
  field => {
    render(<ExploreQueryControls {...base} query={{ ...query, [field]: 'scope' }} updateField={vi.fn()} />);
    expect(screen.getByRole('radio', { name: 'exploreTrace.structure.mode' })).toBeDisabled();
    expect(screen.getByRole('radio', { name: 'exploreTrace.structure.spans' })).toBeEnabled();
  }
);
