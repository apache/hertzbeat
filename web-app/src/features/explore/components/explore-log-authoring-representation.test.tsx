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

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { TFunction } from 'i18next';
import { afterEach, expect, it, vi } from 'vitest';
import { DEFAULT_LOG_ANALYSIS } from '@/platform/perses';
import { ExploreLogAuthoringRepresentation } from './explore-log-authoring-representation';

afterEach(cleanup);
const t = ((key: string) => key) as TFunction;
const current = { ...DEFAULT_LOG_ANALYSIS, representation: 'timeseries' as const };
const fields = [{ id: 'builtin:serviceName', source: 'builtin' as const, key: 'serviceName' }];
function setup(pending = false) {
  const apply = vi.fn(() => true);
  render(
    <ExploreLogAuthoringRepresentation
      current={current}
      raw={JSON.stringify(current)}
      draftRaw={pending ? JSON.stringify({ ...current, limit: 5 }) : JSON.stringify(current)}
      fields={fields}
      onRepresentationChange={vi.fn()}
      onSettingsApply={apply}
      t={t}
    />
  );
  return apply;
}
it('keeps timeseries controls in settings without inserting an authoring row', () => {
  setup();
  expect(screen.queryByRole('combobox', { name: 'explore.logAnalysis.by' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'explore.logAnalysis.label' }));
  expect(screen.getByRole('combobox', { name: 'explore.logAnalysis.by' })).toBeInTheDocument();
});
it.each(['group', 'measure', 'graph'] as const)('focuses the intended Ant field for a %s handoff', async intent => {
  const field = { id: 'attribute:duration', key: 'duration', source: 'attribute' as const };
  const value = {
    ...current,
    field: fields[0]!.id,
    measure: { function: 'avg' as const, field: field.id },
    order: 'measure-desc' as const
  };
  const onFocused = vi.fn();
  render(
    <ExploreLogAuthoringRepresentation
      current={value}
      raw={JSON.stringify(value)}
      draftRaw={JSON.stringify(value)}
      fields={[...fields, field]}
      onRepresentationChange={vi.fn()}
      onSettingsApply={vi.fn()}
      focusIntent={intent}
      onFocused={onFocused}
      t={t}
    />
  );
  const settings = screen.getByRole('button', { name: 'explore.logAnalysis.label' });
  expect(settings).toHaveFocus();
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(settings);
  const name = intent === 'group' ? 'explore.logAnalysis.by' : 'explore.logAnalysis.measureField';
  await waitFor(() => expect(onFocused).toHaveBeenCalledTimes(1));
  expect(screen.getByRole('combobox', { name })).toHaveFocus();
});

it('keeps a pending analysis draft out of the inline authoring area', () => {
  setup(true);
  expect(screen.queryByRole('combobox', { name: 'explore.logAnalysis.by' })).not.toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent('explore.logAnalysis.pending');
});
it('keeps aggregation controls out of the raw log list', () => {
  render(
    <ExploreLogAuthoringRepresentation
      current={DEFAULT_LOG_ANALYSIS}
      raw={undefined}
      draftRaw={undefined}
      fields={fields}
      onRepresentationChange={vi.fn()}
      onSettingsApply={vi.fn()}
      t={t}
    />
  );
  expect(screen.queryByRole('button', { name: 'explore.logAnalysis.label' })).not.toBeInTheDocument();
  expect(screen.queryByRole('combobox', { name: 'explore.logAnalysis.by' })).not.toBeInTheDocument();
});

it('reopens a saved table and keeps its additional measures when ranking changes', async () => {
  const legacy = {
    ...DEFAULT_LOG_ANALYSIS,
    representation: 'table' as const,
    additionalMeasures: [{ function: 'avg' as const, field: 'attribute:duration' }]
  };
  const raw = JSON.stringify(legacy);
  const apply = vi.fn(() => true);
  render(
    <ExploreLogAuthoringRepresentation
      current={legacy}
      raw={raw}
      draftRaw={raw}
      fields={fields}
      onRepresentationChange={vi.fn()}
      onSettingsApply={apply}
      t={t}
    />
  );
  expect(screen.getByRole('button', { name: 'explore.logAnalysis.table' })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(screen.getByRole('button', { name: 'explore.logAnalysis.label' }));
  expect(screen.getByText('explore.logAnalysis.avg')).toBeVisible();
  expect(screen.getByRole('button', { name: 'explore.logAnalysis.removeMeasure' })).toHaveAccessibleName(
    'explore.logAnalysis.removeMeasure'
  );
  expect(screen.getByRole('combobox', { name: 'explore.logAnalysis.limit' })).toBeEnabled();
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'explore.logAnalysis.order' }));
  fireEvent.click(
    await screen.findByText('explore.logAnalysis.bottom', { selector: '.ant-select-item-option-content' })
  );
  fireEvent.click(screen.getByRole('button', { name: 'common.confirm' }));
  expect(apply).toHaveBeenCalledWith({ ...legacy, order: 'count-asc' });
});

it('keeps a query set on time series without exposing incompatible group actions', () => {
  const value = {
    ...current,
    querySet: {
      version: 2 as const,
      queries: [
        {
          refId: 'a',
          alias: 'a',
          visible: true,
          search: 'checkout',
          analysis: { limit: 20, order: 'count-desc' as const, minCount: 1 }
        }
      ],
      formulas: [],
      nextSourceOrdinal: 2,
      nextFormulaSeq: 1
    }
  };
  render(
    <ExploreLogAuthoringRepresentation
      current={value}
      raw={undefined}
      draftRaw={undefined}
      fields={fields}
      onRepresentationChange={vi.fn()}
      onSettingsApply={vi.fn()}
      t={t}
    />
  );
  expect(screen.queryByRole('button', { name: 'explore.logAnalysis.toplist' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'explore.logAnalysis.table' })).not.toBeInTheDocument();
});

it('keeps multi-field grouping intact and explains why Toplist needs a single field', () => {
  const value = {
    ...current,
    representation: 'table' as const,
    grouping: {
      version: 1 as const,
      dimensions: [
        { field: 'attribute:route', limit: 4 },
        { field: 'attribute:code', limit: 5 }
      ]
    }
  };
  const raw = JSON.stringify(value);
  const change = vi.fn();
  render(
    <ExploreLogAuthoringRepresentation
      current={value}
      raw={raw}
      draftRaw={raw}
      fields={fields}
      onRepresentationChange={change}
      onSettingsApply={vi.fn()}
      t={t}
    />
  );
  const toplist = screen.getByRole('button', { name: 'explore.logAnalysis.toplist' });
  expect(toplist).toBeDisabled();
  expect(toplist).toHaveAttribute('title', 'explore.logAnalysis.toplistGrouping');
  fireEvent.click(toplist);
  expect(change).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'explore.logAnalysis.table' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'explore.logAnalysis.timeseries' })).toBeEnabled();
});

it('prevents adding a second grouping dimension from Toplist settings', () => {
  const value = { ...current, representation: 'toplist' as const, field: 'attribute:route' };
  const raw = JSON.stringify(value);
  render(
    <ExploreLogAuthoringRepresentation
      current={value}
      raw={raw}
      draftRaw={raw}
      fields={fields}
      onRepresentationChange={vi.fn()}
      onSettingsApply={vi.fn()}
      t={t}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: 'explore.logAnalysis.label' }));
  const add = screen.getByRole('button', { name: 'explore.logAnalysis.addGrouping' });
  expect(add).toBeDisabled();
  expect(add).toHaveAttribute('title', 'explore.logAnalysis.toplistGrouping');
});
