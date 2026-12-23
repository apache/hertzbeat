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

import { useState } from 'react';
import { ConfigProvider } from 'antd';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { parseHertzBeatDashboardDocument } from '@/platform/perses';
import { blankDashboard } from '../model/signal-dashboard-authoring';
import { addEmptyDashboardPanel, newDashboardPanel } from '../model/signal-dashboard-panels';
import * as monitorApi from '../api/native-dashboard-api';
import { DashboardMonitorPicker } from './dashboard-monitor-picker';
import { DashboardMonitorFields } from './dashboard-monitor-fields';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-US' } })
}));
vi.mock('../api/native-dashboard-api', () => ({
  findDashboardMonitors: (app: string | undefined, search: string) =>
    Promise.resolve(
      [
        { id: 1, name: 'Host', app: 'linux' },
        { id: 2, name: 'Site A', app: 'website' },
        { id: 3, name: 'Site B', app: 'website' }
      ].filter(row => (!app || row.app === app) && row.name.includes(search))
    ),
  getDashboardMonitor: (id: number) => Promise.resolve({ id, name: 'Site B', app: 'website' }),
  getDashboardMetricCatalog: () =>
    Promise.resolve([
      {
        key: 'summary',
        names: {},
        dimensions: [{ key: 'host', names: {}, unit: null }],
        fields: [{ key: 'usage', names: {}, unit: '%' }]
      }
    ])
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('keeps the next page reachable when every first-page monitor is filtered out', async () => {
  const first = Array.from({ length: 50 }, (_, i) => ({
    id: i + 1,
    name: 'Site ' + i,
    app: 'website',
    instance: null
  }));
  const next = { id: 51, name: 'Node', app: 'linux', instance: null };
  const load = vi.spyOn(monitorApi, 'findDashboardMonitors').mockResolvedValueOnce(first).mockResolvedValueOnce([next]);
  const select = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ConfigProvider getPopupContainer={trigger => trigger?.closest('label') ?? document.body}>
        <DashboardMonitorPicker app="linux" ids={[]} compareTo={80} label={label('compare')} onChange={select} />
      </ConfigProvider>
    </QueryClientProvider>
  );
  const more = await screen.findByRole('button', { name: label('more') });
  expect(control('compare')).toBeEnabled();
  fireEvent.click(more);
  await choose('compare', 'Node · linux (#51)');
  expect(select).toHaveBeenCalledWith([next]);
  expect(load.mock.calls.map(call => call[2])).toEqual([0, 1]);
  expect(screen.queryByRole('button', { name: label('more') })).toBeNull();
});

const label = (name: string) => 'signalDashboard.native.' + name;
const control = (name: string) => screen.getByRole('combobox', { name: label(name) });

function setup(title = 'Panel') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let latest = addEmptyDashboardPanel(blankDashboard('test', 'Test'), 'panel', title);
  const panel = newDashboardPanel('TimeSeriesChart', title);
  latest.spec.panels.panel = panel;
  panel.spec.queries[0].spec.plugin.spec.query = {
    signal: 'metrics',
    queryKind: 'time-series',
    metric: { name: '', monitor: { mode: 'fixed', app: '', group: '', ids: [] } }
  };
  function Form() {
    const [document, setDocument] = useState(latest);
    return (
      <DashboardMonitorFields
        panelId="panel"
        document={document}
        disabled={false}
        update={next => {
          latest = next;
          setDocument(next);
        }}
      />
    );
  }
  render(
    <QueryClientProvider client={client}>
      <ConfigProvider getPopupContainer={trigger => trigger?.closest('label') ?? document.body}>
        <Form />
      </ConfigProvider>
    </QueryClientProvider>
  );
  return Object.assign(() => latest.spec.panels.panel!, { parse: () => parseHertzBeatDashboardDocument(latest) });
}

function openOptions(name: string) {
  const input = control(name);
  fireEvent.mouseDown(input);
  return within(input.closest('label')!);
}

async function choose(name: string, option: string) {
  await waitFor(() => expect(control(name)).toBeEnabled());
  const menu = openOptions(name);
  fireEvent.click(await menu.findByText(option, { selector: '.ant-select-item-option-content' }));
}

it('shows the next required field and permits applying a single host with no peers', async () => {
  const panel = setup();
  await choose('monitor', 'Host · linux (#1)');
  await waitFor(() => expect(control('compare')).toBeDisabled());
  expect(screen.getByText(label('noPeers'))).toBeVisible();
  expect(control('field')).toBeDisabled();
  expect(screen.getByText(label('chooseGroupFirst'))).toBeVisible();
  await choose('group', 'summary');
  await choose('field', 'usage (%)');
  expect(panel.parse).not.toThrow();
  expect(panel().spec.display.name).toBe('Panel');
});

it('identifies the selected metric group in a generated title', async () => {
  const panel = setup('signalDashboard.newPanel');
  await choose('monitor', 'Host · linux (#1)');
  await choose('group', 'summary');
  await choose('field', 'usage (%)');
  expect(panel().spec.display.name).toBe('summary / usage');
});

it('offers only same-type peers and retains the primary when adding a comparison', async () => {
  const panel = setup();
  await choose('monitor', 'Site A · website (#2)');
  const menu = openOptions('compare');
  await menu.findByRole('option', { name: 'Site B · website (#3)' });
  fireEvent.change(control('compare'), { target: { value: 'missing' } });
  await menu.findByText(label('noMonitors'));
  expect(control('compare')).toHaveValue('missing');
  expect(control('compare')).toBeEnabled();
  fireEvent.change(control('compare'), { target: { value: '' } });
  const peer = await menu.findByText('Site B · website (#3)', { selector: '.ant-select-item-option-content' });
  expect(menu.queryByRole('option', { name: 'Site A · website (#2)' })).toBeNull();
  expect(menu.queryByRole('option', { name: 'Host · linux (#1)' })).toBeNull();
  fireEvent.click(peer);
  expect(panel().spec.queries[0]!.spec.plugin.spec.query).toMatchObject({ metric: { monitor: { ids: [2, 3] } } });
});

it('clears the previous metric, dimension and comparison when the monitor application changes', async () => {
  const panel = setup();
  await choose('monitor', 'Site A · website (#2)');
  await choose('group', 'summary');
  await choose('field', 'usage (%)');
  await choose('dimension', 'host');
  await choose('compare', 'Site B · website (#3)');
  await choose('monitor', 'Host · linux (#1)');
  expect(panel().spec.queries[0]!.spec.plugin.spec.query).toEqual({
    signal: 'metrics',
    queryKind: 'time-series',
    metric: { name: '', monitor: { mode: 'fixed', app: 'linux', group: '', ids: [1] } }
  });
  expect(control('field')).toBeDisabled();
  expect(panel.parse).toThrow();
});
