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

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionContext } from '@/core/auth/session-context';
import { ApiMessageError } from '@/core/http/api-message';
import { i18n, initializeI18n, loadLocale } from '@/core/i18n/i18n';
import { loadPipelinePolicy, previewPipelines, savePipelinePolicy } from '../api/log-pipeline-api';
import type { Pipeline, PipelinePreview } from '../model/log-pipeline';
import { LogPipelinesPage } from './log-pipelines-page';

vi.mock('../api/log-pipeline-api', () => ({
  loadPipelinePolicy: vi.fn(),
  previewPipelines: vi.fn(),
  savePipelinePolicy: vi.fn()
}));
const initial: Pipeline = {
  name: 'clean',
  query: '*',
  enabled: true,
  processors: [{ type: 'exclude_attribute', source: 'old' }]
};
const policy = { workspace: 'blue', revision: 7, pipelines: [initial] };
const raw = '{ "resourceLogs":[{"scopeLogs":[{"logRecords":[{"timeUnixNano":"1796533654557999999"}]}]}] }';
const fieldCases = [
  ['log_message_remapper', 'msg'],
  ['log_date_remapper', 'reqTimeMillis'],
  ['log_status_remapper', 'level'],
  ['service_remapper', 'Workload'],
  ['span_remapper', 'dd.span_id'],
  ['trace_remapper', 'dd.trace_id']
] as const;

function mount(workspace = 'blue', roles = ['ADMIN']) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } }
  });
  const tree = (space: string) => (
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={client}>
        <SessionContext.Provider
          value={{
            loading: false,
            retry: vi.fn(),
            session: { authenticated: true, username: 'operator', roles, workspaceId: space, expiresAt: null }
          }}
        >
          <LogPipelinesPage />
        </SessionContext.Provider>
      </QueryClientProvider>
    </I18nextProvider>
  );
  const view = render(tree(workspace));
  return (space: string) => view.rerender(tree(space));
}
function click(id: string) {
  fireEvent.click(screen.getByTestId(id));
}
function fill(id: string, value: string) {
  fireEvent.change(screen.getByTestId(id), { target: { value } });
}
function row(n: number) {
  return within(screen.getAllByTestId('pipeline-row')[n]!);
}
async function edit() {
  fireEvent.click(await screen.findByTestId('pipeline-edit'));
}

describe('administrator log pipeline workspace', () => {
  beforeAll(async () => {
    await initializeI18n();
    await loadLocale('en-US');
  });
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(loadPipelinePolicy).mockResolvedValue(policy);
    vi.mocked(savePipelinePolicy).mockImplementation((workspace, revision, pipelines) =>
      Promise.resolve({ workspace, revision: revision + 1, pipelines })
    );
  });
  afterEach(cleanup);

  it('previews and saves named Grok rules with reusable helpers on the selected source', async () => {
    mount();
    await edit();
    fill('processor-type', 'grok');
    fill('processor-source', 'wire.message');
    const matchRules = 'order %{item} / receipt %{integer:order}\nother %{item}';
    const supportRules = 'item %{notSpace:item:uppercase}';
    fill('grok-match-rules', matchRules);
    fill('grok-support-rules', supportRules);
    fill('pipeline-sample', raw);
    click('pipeline-preview');
    const processors = [{ type: 'grok', source: 'wire.message', grok: { matchRules, supportRules } }];
    await waitFor(() => expect(previewPipelines).toHaveBeenCalledWith('blue', [{ ...initial, processors }], raw));
    click('pipeline-save');
    await waitFor(() => expect(savePipelinePolicy).toHaveBeenCalledWith('blue', 7, [{ ...initial, processors }]));
    await edit();
    expect(screen.getByTestId('grok-match-rules')).toHaveValue(matchRules);
    expect(screen.getByTestId('grok-support-rules')).toHaveValue(supportRules);
    click('pipeline-cancel');
  });

  it('saves inline lookup CSV and distinguishes an empty fallback from an unset fallback', async () => {
    mount();
    await edit();
    fill('processor-type', 'lookup');
    fill('processor-target', 'name');
    const csv = '01,coffee\n02,"two, items"';
    fill('lookup-csv', csv);
    click('lookup-use-default');
    click('pipeline-save');
    const lookup = { type: 'lookup', source: 'old', target: 'name', lookup: { csv, defaultValue: '' } };
    await waitFor(() =>
      expect(savePipelinePolicy).toHaveBeenCalledWith('blue', 7, [{ ...initial, processors: [lookup] }])
    );
    await edit();
    expect(screen.getByTestId('lookup-csv')).toHaveValue(csv);
    expect(screen.getByTestId('lookup-use-default')).toBeChecked();
    click('lookup-use-default');
    click('pipeline-cancel');
    expect(savePipelinePolicy).toHaveBeenCalledTimes(1);
  });

  it('shows ordered configuration and cancels an edit without a write', async () => {
    mount();
    expect(await screen.findByText('clean')).toBeVisible();
    expect(row(0).getByText('old')).toBeVisible();
    await edit();
    fill('pipeline-name', 'draft');
    click('pipeline-enabled');
    click('pipeline-cancel');
    expect(await screen.findByText('clean')).toBeVisible();
    expect(savePipelinePolicy).not.toHaveBeenCalled();
    expect(previewPipelines).not.toHaveBeenCalled();
  });

  it('adds, reorders, toggles and removes pipelines and processors before one revisioned save', async () => {
    mount();
    await edit();
    click('pipeline-add');
    const added = row(1);
    fireEvent.change(added.getByTestId('pipeline-name'), { target: { value: 'map' } });
    fireEvent.change(added.getByTestId('pipeline-query'), { target: { value: 'service:billing' } });
    fireEvent.click(added.getByTestId('pipeline-enabled'));
    fireEvent.click(added.getByTestId('processor-add'));
    const mapper = within(added.getByTestId('processor-row'));
    fireEvent.change(mapper.getByTestId('processor-source'), { target: { value: 'code' } });
    fireEvent.change(mapper.getByTestId('processor-target'), { target: { value: 'status' } });
    fireEvent.change(mapper.getByTestId('processor-format'), { target: { value: 'integer' } });
    fireEvent.click(mapper.getByTestId('processor-override'));
    fireEvent.click(mapper.getByTestId('processor-preserve'));
    fireEvent.click(added.getByTestId('processor-add'));
    const exclude = within(added.getAllByTestId('processor-row')[1]!);
    fireEvent.change(exclude.getByTestId('processor-source'), { target: { value: 'tmp' } });
    fireEvent.change(exclude.getByTestId('processor-type'), { target: { value: 'exclude_attribute' } });
    expect(exclude.queryByTestId('processor-target')).toBeNull();
    fireEvent.click(exclude.getByTestId('processor-up'));
    fireEvent.click(added.getByTestId('processor-add'));
    fireEvent.click(within(added.getAllByTestId('processor-row')[2]!).getByTestId('processor-remove'));
    fireEvent.click(added.getByTestId('pipeline-up'));
    expect(row(0).getByTestId('pipeline-name')).toHaveValue('map');
    click('pipeline-add');
    fireEvent.click(row(2).getByTestId('pipeline-remove'));
    click('pipeline-save');
    const expected = {
      name: 'map',
      query: 'service:billing',
      enabled: false,
      processors: [
        { type: 'exclude_attribute', source: 'tmp' },
        {
          type: 'remapper',
          source: 'code',
          target: 'status',
          format: 'integer',
          overrideTarget: true,
          preserveSource: true
        }
      ]
    };
    await waitFor(() => expect(savePipelinePolicy).toHaveBeenCalledWith('blue', 7, [expected, initial]));
    expect(await screen.findByTestId('pipeline-edit')).toBeVisible();
    expect(screen.getAllByTestId('pipeline-row')[0]).toHaveTextContent('map');
  });

  it('previews the unsaved order with exact sample/output and clears outdated or late results', async () => {
    const preview: PipelinePreview = {
      workspace: 'blue',
      steps: [{ name: 'draft', enabled: true, matched: 2, changed: 1 }],
      output: raw + '\n'
    };
    vi.mocked(previewPipelines).mockResolvedValueOnce(preview);
    mount();
    await edit();
    fill('pipeline-name', 'draft');
    fill('pipeline-sample', raw);
    click('pipeline-preview');
    expect((await screen.findByTestId('pipeline-output')).textContent).toBe(raw + '\n');
    expect(
      within(screen.getByTestId('pipeline-step'))
        .getAllByRole('cell')
        .map(c => c.textContent)
    ).toEqual(['draft', 'Enabled', '2', '1']);
    expect(previewPipelines).toHaveBeenCalledWith('blue', [{ ...initial, name: 'draft' }], raw);
    let complete!: (value: PipelinePreview) => void;
    vi.mocked(previewPipelines).mockImplementationOnce(
      () =>
        new Promise(resolve => {
          complete = resolve;
        })
    );
    fill('pipeline-sample', raw + ' ');
    expect(screen.queryByTestId('pipeline-output')).toBeNull();
    click('pipeline-preview');
    await waitFor(() => expect(previewPipelines).toHaveBeenCalledTimes(2));
    fill('pipeline-query', 'service:changed');
    await act(() => {
      complete(preview);
      return Promise.resolve();
    });
    expect(screen.queryByTestId('pipeline-output')).toBeNull();
    expect(savePipelinePolicy).not.toHaveBeenCalled();
  });

  it('preserves the draft including the sample on 409 and shows the latest saved policy on cancel', async () => {
    vi.mocked(loadPipelinePolicy)
      .mockResolvedValueOnce(policy)
      .mockResolvedValue({ ...policy, revision: 8, pipelines: [{ ...initial, name: 'remote' }] });
    vi.mocked(savePipelinePolicy).mockRejectedValue(new ApiMessageError('pipeline_revision_changed', { status: 409 }));
    mount();
    await edit();
    fill('pipeline-name', 'local');
    fill('pipeline-sample', raw);
    click('pipeline-save');
    expect(await screen.findByTestId('pipeline-conflict')).toBeVisible();
    expect(screen.getByTestId('pipeline-name')).toHaveValue('local');
    expect(screen.getByTestId('pipeline-sample')).toHaveValue(raw);
    expect(screen.getByTestId('pipeline-save')).toBeDisabled();
    click('pipeline-cancel');
    expect(await screen.findByText('remote')).toBeVisible();
    expect(savePipelinePolicy).toHaveBeenCalledTimes(1);
  });

  it('shows invalid-sample and invalid-policy errors without losing the editable inputs', async () => {
    vi.mocked(previewPipelines).mockRejectedValue(new ApiMessageError('invalid_pipeline_sample', { status: 400 }));
    vi.mocked(savePipelinePolicy).mockRejectedValue(new ApiMessageError('invalid_log_pipeline', { status: 400 }));
    mount();
    await edit();
    fill('pipeline-sample', 'broken');
    click('pipeline-preview');
    expect(await screen.findByText(i18n.t('logPipelines.invalidSample'))).toBeVisible();
    fill('pipeline-name', 'local');
    click('pipeline-save');
    expect(await screen.findByText(i18n.t('logPipelines.invalid'))).toBeVisible();
    expect(screen.getByTestId('pipeline-name')).toHaveValue('local');
    expect(screen.getByTestId('pipeline-sample')).toHaveValue('broken');
  });

  it('clears the active draft on a workspace change and presents read failures separately from an empty policy', async () => {
    vi.mocked(loadPipelinePolicy)
      .mockResolvedValueOnce(policy)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ workspace: 'red', revision: 0, pipelines: [] });
    const switchWorkspace = mount();
    await edit();
    fill('pipeline-name', 'private draft');
    switchWorkspace('red');
    expect(screen.queryByDisplayValue('private draft')).toBeNull();
    expect(await screen.findByText(i18n.t('logPipelines.loadFailed'))).toBeVisible();
    expect(screen.queryByTestId('pipeline-edit')).toBeNull();
    click('pipeline-refresh');
    expect(await screen.findByText(i18n.t('logPipelines.empty'))).toBeVisible();
    expect(await screen.findByTestId('pipeline-edit')).toBeEnabled();
  });

  it('hides the cached policy and draft when the refreshed workspace read denies access', async () => {
    vi.mocked(loadPipelinePolicy)
      .mockResolvedValueOnce(policy)
      .mockRejectedValue(new ApiMessageError('pipeline_admin_required', { status: 403 }));
    mount();
    await edit();
    fill('pipeline-name', 'private draft');
    click('pipeline-refresh');
    expect(await screen.findByText(i18n.t('common.permission.roleRequiredDescription'))).toBeVisible();
    expect(screen.queryByTestId('pipeline-save')).toBeNull();
    expect(screen.queryByDisplayValue('private draft')).toBeNull();
  });

  it('limits the page and requests to administrators', () => {
    mount('blue', ['USER']);
    expect(screen.queryByTestId('log-pipelines-page')).toBeNull();
    expect(loadPipelinePolicy).not.toHaveBeenCalled();
  });

  it.each(fieldCases)('previews, saves and displays ordered source attributes for %s', async (type, source) => {
    vi.mocked(previewPipelines).mockResolvedValue({
      workspace: 'blue',
      steps: [{ name: 'clean', enabled: true, matched: 1, changed: 1 }],
      output: raw
    });
    mount();
    await edit();
    fill('processor-type', type);
    expect(screen.getByTestId('processor-type')).toHaveValue(type);
    expect(screen.getByTestId('processor-source')).toBeRequired();
    for (const id of ['processor-target', 'processor-format', 'processor-preserve', 'processor-override'])
      expect(screen.queryByTestId(id)).toBeNull();
    if (type === 'span_remapper' || type === 'trace_remapper')
      expect(screen.getByTestId('processor-id-format')).toHaveValue('auto');
    else expect(screen.queryByTestId('processor-id-format')).toBeNull();
    fill('processor-source', source);
    fill('processor-fallback-sources', 'event.second,');
    expect(screen.getByTestId('processor-fallback-sources')).toHaveValue('event.second,');
    fill('processor-fallback-sources', 'event.second, event.third');
    fill('pipeline-sample', raw);
    const processors = [{ type, source, fallbackSources: ['event.second', 'event.third'] }];
    const draft = [{ ...initial, processors }];
    click('pipeline-preview');
    expect(await screen.findByTestId('pipeline-output')).toHaveTextContent('resourceLogs');
    expect(previewPipelines).toHaveBeenCalledWith('blue', draft, raw);
    expect(savePipelinePolicy).not.toHaveBeenCalled();
    click('pipeline-save');
    await waitFor(() => expect(savePipelinePolicy).toHaveBeenCalledWith('blue', 7, draft));
    await screen.findByTestId('pipeline-edit');
    expect(screen.getByTestId('processor-row')).toHaveTextContent(i18n.t('logPipelines.fieldRemappers.' + type));
    const summary = within(screen.getByTestId('processor-row'));
    expect(summary.getByText(source)).toBeVisible();
    expect(summary.getByText('event.second, event.third')).toBeVisible();
    await edit();
    expect(screen.getByTestId('processor-type')).toHaveValue(type);
    expect(screen.getByTestId('processor-fallback-sources')).toHaveValue('event.second, event.third');
  });

  it('clears edited URL fallback sources when switching to a date remapper', async () => {
    mount();
    await edit();
    fill('processor-type', 'url');
    fill('processor-fallback-sources', 'alternate.url, another.source');
    fill('processor-type', 'log_date_remapper');
    expect(screen.getByTestId('processor-fallback-sources')).toHaveValue('');
    click('pipeline-save');
    await waitFor(() =>
      expect(savePipelinePolicy).toHaveBeenCalledWith('blue', 7, [
        { ...initial, processors: [{ type: 'log_date_remapper', source: 'old' }] }
      ])
    );
  });

  it('saves a decoded integer and a URL with ordered fallback sources', async () => {
    mount();
    await edit();
    fill('processor-type', 'decoder');
    fill('processor-source', 'receipt.hex');
    fill('processor-target', 'order');
    fill('processor-format', 'hex_integer');
    click('processor-add');
    const second = within(screen.getAllByTestId('processor-row')[1]!);
    fireEvent.change(second.getByTestId('processor-type'), { target: { value: 'url' } });
    expect(second.getByTestId('processor-source')).toHaveValue('http.url');
    expect(second.getByTestId('processor-target')).toHaveValue('http.url_details');
    fireEvent.change(second.getByTestId('processor-fallback-sources'), { target: { value: 'alternate.url' } });
    click('pipeline-save');
    expect(await screen.findByTestId('pipeline-edit')).toBeVisible();
    expect(savePipelinePolicy).toHaveBeenCalledWith('blue', 7, [
      {
        ...initial,
        processors: [
          { type: 'decoder', source: 'receipt.hex', target: 'order', format: 'hex_integer' },
          { type: 'url', source: 'http.url', target: 'http.url_details', fallbackSources: ['alternate.url'] }
        ]
      }
    ]);
    expect(screen.getByText('alternate.url')).toBeVisible();
  });

  it.each([
    ['arithmetic', 'expression', '(end-ns - start-ns) / 1000'],
    ['string_builder', 'template', 'Order %{order.id}']
  ] as const)('saves the %s expression and missing-value option', async (type, field, content) => {
    mount();
    await edit();
    fill('processor-type', type);
    expect(screen.getByTestId('processor-calculation')).toBeRequired();
    expect(screen.getByTestId('processor-replace-missing')).not.toBeChecked();
    fill('processor-calculation', content);
    fill('processor-target', 'result');
    click('processor-replace-missing');
    click('pipeline-save');
    expect(await screen.findByTestId('pipeline-edit')).toBeVisible();
    expect(savePipelinePolicy).toHaveBeenCalledWith('blue', 7, [
      { ...initial, processors: [{ type, [field]: content, target: 'result', replaceMissing: true }] }
    ]);
    expect(screen.getByText(content)).toBeVisible();
  });

  it.each([
    { type: 'arithmetic', expression: '9007199254740993 -\norder.id', target: 'difference', replaceMissing: true },
    {
      type: 'string_builder',
      template: 'Order  %{order.id}\r\nItems\r%{receipt.entries.item}\nTotal',
      target: 'receipt',
      replaceMissing: false
    }
  ] as const)('edits a saved multiline $type without losing literal text on the first change', async processor => {
    const numeric = processor.type === 'arithmetic';
    const content = numeric ? processor.expression : processor.template;
    const missingLabel = i18n.t(numeric ? 'logPipelines.missingZero' : 'logPipelines.missingEmpty');
    vi.mocked(loadPipelinePolicy).mockResolvedValue({
      ...policy,
      pipelines: [{ ...initial, processors: [processor] }]
    });
    vi.mocked(previewPipelines).mockResolvedValue({
      workspace: 'blue',
      steps: [{ name: initial.name, enabled: true, matched: 1, changed: 1 }],
      output: raw
    });
    mount();
    await edit();
    const input = screen.getByTestId<HTMLInputElement | HTMLTextAreaElement>('processor-calculation');
    expect(input).toHaveValue(content.replace(/\r\n?/g, '\n'));
    const missing = screen.getByRole('checkbox', { name: missingLabel });
    expect(missing).toHaveProperty('checked', processor.replaceMissing);
    const originalWord = numeric ? 'order.id' : 'Items';
    const newWord = numeric ? 'base.id' : 'Order items';
    const editedContent = content.replace(originalWord, newWord);
    fill('processor-calculation', input.value.replace(originalWord, newWord));
    fireEvent.click(missing);
    const edited = numeric ? { ...processor, expression: editedContent } : { ...processor, template: editedContent };
    const draft = [{ ...initial, processors: [{ ...edited, replaceMissing: !processor.replaceMissing }] }];
    fill('pipeline-sample', raw);
    click('pipeline-preview');
    expect(await screen.findByTestId('pipeline-output')).toHaveTextContent('resourceLogs');
    expect(previewPipelines).toHaveBeenCalledWith('blue', draft, raw);
    expect(savePipelinePolicy).not.toHaveBeenCalled();
    click('pipeline-save');
    const summary = await screen.findByRole('listitem');
    expect(savePipelinePolicy).toHaveBeenCalledWith('blue', 7, draft);
    expect(summary.querySelector('code')?.textContent).toBe(editedContent);
    expect(summary.textContent?.includes(missingLabel)).toBe(!processor.replaceMissing);
  });

  it('resets calculation options when switching between a service remapper, a formula, a template and a URL', async () => {
    mount();
    await edit();
    fill('processor-type', 'service_remapper');
    fill('processor-fallback-sources', 'alternate.service');
    fill('processor-type', 'arithmetic');
    expect(screen.queryByTestId('processor-source')).toBeNull();
    expect(screen.queryByTestId('processor-fallback-sources')).toBeNull();
    fill('processor-calculation', 'order.id + 1');
    fill('processor-target', 'next.id');
    click('processor-replace-missing');
    fill('processor-type', 'string_builder');
    expect(screen.getByTestId('processor-calculation')).toHaveValue('');
    expect(screen.getByTestId('processor-target')).toHaveValue('');
    expect(screen.getByTestId('processor-replace-missing')).not.toBeChecked();
    fill('processor-calculation', 'Order %{order.id}');
    fill('processor-target', 'label');
    fill('processor-type', 'url');
    expect(screen.queryByTestId('processor-calculation')).toBeNull();
    expect(screen.queryByTestId('processor-replace-missing')).toBeNull();
    expect(screen.getByTestId('processor-fallback-sources')).toHaveValue('');
    click('pipeline-save');
    await screen.findByTestId('pipeline-edit');
    expect(savePipelinePolicy).toHaveBeenCalledWith('blue', 7, [
      { ...initial, processors: [{ type: 'url', source: 'http.url', target: 'http.url_details' }] }
    ]);
  });

  it('saves ordered category filters and reopens them with their query and target', async () => {
    mount();
    await edit();
    fill('processor-type', 'category');
    fill('processor-target', 'response.class');
    fill('category-name', 'success');
    fill('category-query', '@http.status_code:200');
    click('category-add');
    const second = within(screen.getAllByTestId('category-row')[1]!);
    fireEvent.change(second.getByTestId('category-name'), { target: { value: 'other' } });
    fireEvent.change(second.getByTestId('category-query'), { target: { value: '*' } });
    fireEvent.click(second.getByTestId('category-up'));
    click('pipeline-save');
    const categories = [
      { name: 'other', query: '*' },
      { name: 'success', query: '@http.status_code:200' }
    ];
    await waitFor(() =>
      expect(savePipelinePolicy).toHaveBeenCalledWith('blue', 7, [
        { ...initial, processors: [{ type: 'category', target: 'response.class', categories }] }
      ])
    );
    expect(await screen.findByText('response.class')).toBeVisible();
    await edit();
    expect(within(screen.getAllByTestId('category-row')[0]!).getByTestId('category-name')).toHaveValue('other');
    fireEvent.click(within(screen.getAllByTestId('category-row')[1]!).getByTestId('category-remove'));
    click('pipeline-cancel');
    expect(await screen.findByText('@http.status_code:200')).toBeVisible();
    expect(savePipelinePolicy).toHaveBeenCalledTimes(1);
  });

  it('offers only available processors and drops fields when switching processor families', async () => {
    mount();
    await edit();
    const options = within(screen.getByTestId('processor-type')).getAllByRole<HTMLOptionElement>('option');
    expect(options.map(option => option.value)).toEqual([
      'remapper',
      'exclude_attribute',
      ...fieldCases.map(([type]) => type),
      'decoder',
      'url',
      'arithmetic',
      'string_builder',
      'category',
      'grok',
      'lookup',
      'array',
      'array_map'
    ]);
    fill('processor-type', 'remapper');
    fill('processor-target', 'discard.target');
    click('processor-preserve');
    click('processor-override');
    fill('processor-type', 'trace_remapper');
    expect(screen.getByTestId('processor-source')).toHaveValue('old');
    fill('processor-id-format', 'hex');
    fill('processor-fallback-sources', 'temp, another');
    fill('processor-type', 'span_remapper');
    expect(screen.getByTestId('processor-fallback-sources')).toHaveValue('temp, another');
    expect(screen.getByTestId('processor-id-format')).toHaveValue('hex');
    fill('processor-type', 'log_status_remapper');
    expect(screen.queryByTestId('processor-id-format')).toBeNull();
    expect(screen.getByTestId('processor-fallback-sources')).toHaveValue('temp, another');
    fill('processor-type', 'exclude_attribute');
    expect(screen.queryByTestId('processor-fallback-sources')).toBeNull();
    fill('processor-type', 'log_date_remapper');
    expect(screen.getByTestId('processor-fallback-sources')).toHaveValue('');
    expect(screen.queryByTestId('processor-id-format')).toBeNull();
    click('pipeline-save');
    await waitFor(() =>
      expect(savePipelinePolicy).toHaveBeenCalledWith('blue', 7, [
        { ...initial, processors: [{ type: 'log_date_remapper', source: 'old' }] }
      ])
    );
  });

  it('switches array operations, clears incompatible settings and saves an ordered element map', async () => {
    mount();
    await edit();
    fill('processor-type', 'array');
    fill('processor-array-operation', 'select');
    fill('processor-array-filter', 'name:paid');
    fill('processor-array-value', 'id');
    fill('processor-source', 'entries');
    fill('processor-target', 'chosen');
    fill('processor-array-operation', 'length');
    expect(screen.queryByTestId('processor-array-filter')).toBeNull();
    expect(screen.queryByTestId('processor-array-value')).toBeNull();
    fill('processor-type', 'array_map');
    expect(screen.getByTestId('processor-preserve')).toBeChecked();
    fill('processor-target', 'mapped');
    fill('array-step-source', '$sourceElem.id');
    fill('array-step-target', '$targetElem.id');
    click('array-step-add');
    const last = within(screen.getAllByTestId('array-map-step')[1]!);
    fireEvent.change(last.getByTestId('array-step-type'), { target: { value: 'arithmetic' } });
    fireEvent.change(last.getByTestId('processor-calculation'), { target: { value: '$sourceElem.id - base' } });
    fireEvent.change(last.getByTestId('array-step-target'), { target: { value: '$targetElem.delta' } });
    click('pipeline-save');
    await screen.findByTestId('pipeline-edit');
    expect(savePipelinePolicy).toHaveBeenCalledWith('blue', 7, [
      {
        ...initial,
        processors: [
          {
            type: 'array_map',
            source: 'entries',
            target: 'mapped',
            preserveSource: true,
            processors: [
              { type: 'remapper', source: '$sourceElem.id', target: '$targetElem.id' },
              {
                type: 'arithmetic',
                expression: '$sourceElem.id - base',
                target: '$targetElem.delta',
                replaceMissing: false
              }
            ]
          }
        ]
      }
    ]);
    await edit();
    expect(screen.getAllByTestId('array-step-target')[1]).toHaveValue('$targetElem.delta');
  });

  it.each(['span_remapper', 'trace_remapper'] as const)(
    'keeps ID text and typed OTLP values intact when choosing the encoding for %s',
    async type => {
      const sample = JSON.stringify({
        resourceLogs: [
          {
            scopeLogs: [
              {
                logRecords: [
                  {
                    attributes: [
                      { key: 'candidate', value: { stringValue: '9007199254740993' } },
                      { key: 'numeric', value: { intValue: '9007199254740993' } },
                      { key: 'binary', value: { bytesValue: 'ACAAAAAAAAE=' } }
                    ]
                  }
                ]
              }
            ]
          }
        ]
      });
      vi.mocked(previewPipelines).mockResolvedValue({
        workspace: 'blue',
        steps: [{ name: 'clean', enabled: true, matched: 1, changed: 1 }],
        output: sample
      });
      mount();
      await edit();
      fill('processor-type', type);
      fill('processor-source', 'candidate');
      fill('processor-fallback-sources', 'numeric, binary');
      fill('pipeline-sample', sample);
      expect(
        within(screen.getByTestId('processor-id-format'))
          .getAllByRole<HTMLOptionElement>('option')
          .map(o => o.value)
      ).toEqual(['auto', 'decimal', 'hex']);
      for (const format of ['decimal', 'auto', 'hex'] as const) {
        fill('processor-id-format', format);
        click('pipeline-preview');
        expect((await screen.findByTestId('pipeline-output')).textContent).toBe(sample);
        expect(previewPipelines).toHaveBeenLastCalledWith(
          'blue',
          [{ ...initial, processors: [{ type, source: 'candidate', fallbackSources: ['numeric', 'binary'], format }] }],
          sample
        );
      }
      click('pipeline-save');
      await screen.findByTestId('pipeline-edit');
      expect(screen.getByTestId('processor-row')).toHaveTextContent(i18n.t('logPipelines.idFormats.hex'));
      await edit();
      expect(screen.getByTestId('processor-id-format')).toHaveValue('hex');
    }
  );
});
