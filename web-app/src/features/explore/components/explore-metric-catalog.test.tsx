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
import { Grid } from 'antd';
import type { TFunction } from 'i18next';
import { afterEach, expect, it, vi } from 'vitest';
import type { MetricInventoryViewModel } from '../model/explore-metric-inventory';
import { ExploreMetricCatalog } from './explore-metric-catalog';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each([false, true])('shows one ready count in the visible catalog heading with desktop=%s', desktop => {
  vi.spyOn(Grid, 'useBreakpoint').mockReturnValue({ md: desktop });
  const model: MetricInventoryViewModel = {
    search: '',
    setSearch: vi.fn(),
    retry: vi.fn(),
    state: 'ready',
    data: {
      context: {
        entityId: null,
        entityType: null,
        entityName: null,
        serviceName: null,
        serviceNamespace: null,
        environment: null,
        operationName: null,
        start: 100,
        end: 200
      },
      source: 'greptime-inventory',
      limit: 100,
      truncated: false,
      items: [
        { metricName: 'cpu', family: 'counter' },
        { metricName: 'memory', family: 'gauge' }
      ]
    }
  };
  const t = ((key: string, options?: { count?: number }) =>
    options?.count == null ? key : `${key}:${options.count}`) as TFunction;
  render(<ExploreMetricCatalog model={model} draftMetric="" committedMetric={undefined} select={vi.fn()} t={t} />);
  const count = screen.getByLabelText('exploreMetric.catalogCount:2');
  expect(count).toBeVisible();
  expect(count).toHaveTextContent('2');
  expect(count.closest(desktop ? 'h3' : 'summary')).not.toBeNull();
  expect(screen.getAllByText('2', { exact: true })).toHaveLength(1);
});

function selectedCatalogModel(): MetricInventoryViewModel {
  return {
    search: '',
    setSearch: vi.fn(),
    retry: vi.fn(),
    state: 'ready',
    data: {
      context: {
        entityId: null,
        entityType: null,
        entityName: null,
        serviceName: null,
        serviceNamespace: null,
        environment: null,
        operationName: null,
        start: 100,
        end: 200
      },
      source: 'greptime-inventory',
      limit: 100,
      truncated: false,
      items: Array.from({ length: 16 }, (_, index) => ({ metricName: `catalog_metric_${index}`, family: 'gauge' }))
    }
  };
}

function catalogGeometry() {
  vi.spyOn(Grid, 'useBreakpoint').mockReturnValue({ md: true });
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(280);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.tagName === 'ASIDE' || this.getAttribute('role') === 'list') return new DOMRect(0, 100, 270, 280);
    const name = this.firstElementChild?.textContent;
    if (this.tagName === 'BUTTON' && name?.startsWith('catalog_metric_')) {
      const index = Number(name.slice('catalog_metric_'.length));
      const owner = this.closest('[role="list"]');
      return new DOMRect(0, 100 + index * 40 - (owner?.scrollTop ?? 0), 270, 40);
    }
    return new DOMRect();
  });
  return { scroll: vi.spyOn(window, 'scrollTo'), focus: vi.spyOn(HTMLElement.prototype, 'focus') };
}

it('reveals the active metric after loading and switching without moving the document or focus', () => {
  const effects = catalogGeometry();
  const model = selectedCatalogModel();
  const props = {
    model,
    draftMetric: 'catalog_metric_15',
    committedMetric: undefined,
    select: vi.fn(),
    t: ((key: string) => key) as TFunction
  };
  const view = render(<ExploreMetricCatalog {...props} model={{ ...model, data: undefined, state: 'loading' }} />);
  const list = screen.getByRole('list', { name: 'exploreMetric.catalog' });
  expect(list.scrollTop).toBe(0);
  view.rerender(<ExploreMetricCatalog {...props} />);
  expect(list.scrollTop).toBeGreaterThan(0);
  expect(list.closest('aside')?.scrollTop).toBe(0);
  view.rerender(<ExploreMetricCatalog {...props} draftMetric="catalog_metric_0" />);
  expect(list.scrollTop).toBe(0);
  expect(effects.scroll).not.toHaveBeenCalled();
  expect(effects.focus).not.toHaveBeenCalled();
  expect(document.documentElement.scrollTop).toBe(0);
});

it('keeps the catalog position when the active metric is absent from the searched inventory', () => {
  const effects = catalogGeometry();
  const model = selectedCatalogModel();
  const filtered = { ...model, search: 'catalog_metric_0', data: { ...model.data!, items: [model.data!.items[0]!] } };
  const props = {
    model: filtered,
    draftMetric: 'catalog_metric_15',
    committedMetric: undefined,
    select: vi.fn(),
    t: ((key: string) => key) as TFunction
  };
  const view = render(<ExploreMetricCatalog {...props} />);
  const list = screen.getByRole('list', { name: 'exploreMetric.catalog' });
  const catalog = list.closest('aside')!;
  catalog.scrollTop = 80;
  view.rerender(<ExploreMetricCatalog {...props} model={{ ...filtered, data: { ...filtered.data } }} />);
  expect(catalog.scrollTop).toBe(80);
  expect(model.setSearch).not.toHaveBeenCalled();
  expect(effects.scroll).not.toHaveBeenCalled();
  expect(effects.focus).not.toHaveBeenCalled();
});

it('keeps the selection visible when the list resizes and disconnects on unmount', () => {
  catalogGeometry();
  let resize: ResizeObserverCallback | undefined;
  const disconnect = vi.fn();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: ResizeObserverCallback) {
        resize = callback;
      }
      observe() {}
      disconnect = disconnect;
    }
  );
  const model = selectedCatalogModel();
  const view = render(
    <ExploreMetricCatalog
      model={model}
      draftMetric="catalog_metric_15"
      committedMetric={undefined}
      select={vi.fn()}
      t={((key: string) => key) as TFunction}
    />
  );
  const list = screen.getByRole('list', { name: 'exploreMetric.catalog' });
  const catalog = list.closest('aside')!;
  list.scrollTop = 0;
  expect(resize).toBeTypeOf('function');
  resize!([], {} as ResizeObserver);
  expect(list.scrollTop).toBeGreaterThan(0);
  expect(catalog.scrollTop).toBe(0);
  view.unmount();
  expect(disconnect).toHaveBeenCalledOnce();
});
it('moves by keyboard inside the list without changing the draft or commandeering modified keys', () => {
  catalogGeometry();
  const select = vi.fn();
  render(
    <ExploreMetricCatalog
      model={selectedCatalogModel()}
      draftMetric="catalog_metric_1"
      committedMetric={undefined}
      select={select}
      t={((key: string) => key) as TFunction}
    />
  );
  const item = (index: number) => screen.getByRole('button', { name: 'catalog_metric_' + index });
  item(1).focus();
  fireEvent.keyDown(item(1), { key: 'ArrowDown' });
  expect(item(2)).toHaveFocus();
  fireEvent.keyDown(item(2), { key: 'End' });
  expect(item(15)).toHaveFocus();
  fireEvent.keyDown(item(15), { key: 'ArrowUp' });
  expect(item(14)).toHaveFocus();
  fireEvent.keyDown(item(14), { key: 'Home', ctrlKey: true });
  expect(item(14)).toHaveFocus();
  fireEvent.keyDown(item(14), { key: 'Home' });
  expect(item(0)).toHaveFocus();
  expect(select).not.toHaveBeenCalled();
  expect(item(1)).toHaveAttribute('aria-pressed', 'true');
});

it('hides stale catalog grouping labels without authorized discovery evidence', () => {
  vi.spyOn(Grid, 'useBreakpoint').mockReturnValue({ md: true });
  const common = {
    model: selectedCatalogModel(),
    draftMetric: 'cpu_usage',
    committedMetric: undefined,
    select: vi.fn(),
    t: ((key: string) => key) as TFunction,
    onGroupBy: vi.fn(),
    groupBy: 'zone'
  };
  const view = render(
    <ExploreMetricCatalog {...common} labelKeys={{ state: 'ready', items: ['zone', 'host'], truncated: true }} />
  );
  expect(screen.getByRole('button', { name: 'zone' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByText('explore.metricComposition.discovery.truncated')).toBeVisible();
  for (const state of ['loading', 'permission', 'unavailable', 'error'] as const) {
    view.rerender(<ExploreMetricCatalog {...common} labelKeys={{ state, items: ['zone'], truncated: false }} />);
    expect(screen.queryByRole('button', { name: 'zone' })).not.toBeInTheDocument();
    expect(screen.getByText('explore.metricComposition.discovery.' + state)).toBeVisible();
  }
  expect(common.onGroupBy).not.toHaveBeenCalled();
  expect(common.select).not.toHaveBeenCalled();
});
