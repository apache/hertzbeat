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

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiFetch } from '@/core/http/http-client';
import type { FieldRemapper, Pipeline } from '../model/log-pipeline';
import { loadPipelinePolicy, previewPipelines, savePipelinePolicy } from './log-pipeline-api';

vi.mock('@/core/http/http-client', () => ({ apiFetch: vi.fn() }));
const fetch = vi.mocked(apiFetch);
const signal = new AbortController().signal;
const pipelines: Pipeline[] = [
  {
    name: 'route',
    enabled: true,
    query: '*',
    processors: [{ type: 'remapper', source: 'http.code', target: 'status' }]
  },
  { name: 'trim', enabled: false, query: '*', processors: [{ type: 'exclude_attribute', source: 'details' }] }
];
const policy = { workspace: 'blue', revision: 5, pipelines };
const steps = [
  { name: 'route', enabled: true, matched: 1, changed: 1 },
  { name: 'trim', enabled: false, matched: 0, changed: 0 }
];
const sample = '{ "resourceLogs":[{"scopeLogs":[{"logRecords":[{"timeUnixNano":18446744073709551615}]}]}] }';
const output = '{\n  "resourceLogs": [{"scopeLogs":[{"logRecords":[{"timeUnixNano":"18446744073709551615"}]}]}]\n}';
function reply(data: unknown, status = 200, msg: string | null = null) {
  fetch.mockResolvedValueOnce(new Response(JSON.stringify({ code: status === 200 ? 0 : 1, data, msg }), { status }));
}
function lastBody() {
  const body = fetch.mock.lastCall?.[1]?.body;
  if (typeof body !== 'string') throw new Error('Expected a JSON request body');
  return JSON.parse(body) as unknown;
}

describe('log pipeline HTTP contracts', () => {
  beforeEach(() => vi.resetAllMocks());
  it('loads either lookup mapping without coercing keys and rejects an ambiguous policy', async () => {
    const lookup = (mapping: object) => ({ type: 'lookup', source: 'order.id', target: 'item', lookup: mapping });
    const csv = '9007199254740992,coffee\r\n9007199254740993,cafe';
    const reference = { table: 'orders', column: 'item' };
    const processors = [lookup({ csv }), lookup({ reference, defaultValue: '' })];
    const data = { ...policy, pipelines: [{ ...pipelines[0], processors }] };
    reply(data);
    expect(await loadPipelinePolicy('blue', signal)).toEqual(data);
    reply({ ...policy, pipelines: [{ ...pipelines[0], processors: [lookup({ csv, reference })] }] });
    await expect(loadPipelinePolicy('blue', signal)).rejects.toThrow();
  });
  it('reads the signed policy and keeps exclude processors minimal after a server round trip', async () => {
    reply({
      ...policy,
      pipelines: [
        {
          ...pipelines[1],
          processors: [
            {
              type: 'exclude_attribute',
              source: 'details',
              target: null,
              format: null,
              preserveSource: false,
              overrideTarget: false
            }
          ]
        }
      ]
    });
    const current = await loadPipelinePolicy('blue', signal);
    expect(current.pipelines).toEqual([pipelines[1]]);
    expect(fetch.mock.lastCall?.[0]).toBe('/api/logs/pipelines');
    expect(fetch.mock.lastCall?.[1]?.signal).toBe(signal);
    reply({ ...current, revision: 6 });
    await savePipelinePolicy('blue', 5, current.pipelines);
    expect(fetch.mock.lastCall?.[1]?.method).toBe('PUT');
    expect(lastBody()).toEqual({ revision: 5, pipelines: [pipelines[1]] });
  });
  it('posts the exact sample string and exposes the untouched OTLP output string and ordered counts', async () => {
    reply({ workspace: 'blue', steps, output });
    expect(await previewPipelines('blue', pipelines, sample)).toEqual({ workspace: 'blue', steps, output });
    expect(fetch.mock.lastCall?.[0]).toBe('/api/logs/pipelines/preview');
    expect(fetch.mock.lastCall?.[1]?.method).toBe('POST');
    expect(lastBody()).toEqual({ pipelines, sample });
  });
  it('round-trips the built-in field remappers with optional ordered fallbacks through GET, POST and PUT', async () => {
    const fallbackSources = ['third', 'second'];
    const processors: FieldRemapper[] = [
      { type: 'log_message_remapper', source: 'first' },
      { type: 'log_date_remapper', source: 'first', fallbackSources },
      { type: 'log_status_remapper', source: 'first', fallbackSources },
      { type: 'service_remapper', source: 'first', fallbackSources },
      { type: 'span_remapper', source: 'first', fallbackSources, format: 'decimal' },
      { type: 'trace_remapper', source: 'first', fallbackSources, format: 'hex' }
    ];
    const draft = [{ name: 'fields', query: '*', enabled: true, processors }];
    const stored = processors.map(p => ({
      target: null,
      format: null,
      preserveSource: false,
      overrideTarget: false,
      ...p,
      fallbackSources: p.fallbackSources ?? null
    }));
    reply({ ...policy, pipelines: [{ ...draft[0], processors: stored }] });
    const current = await loadPipelinePolicy('blue', signal);
    expect(current.pipelines).toEqual(draft);
    reply({ workspace: 'blue', steps: [{ name: 'fields', enabled: true, matched: 1, changed: 1 }], output });
    await previewPipelines('blue', current.pipelines, sample);
    expect(lastBody()).toEqual({ pipelines: draft, sample });
    reply({
      ...policy,
      revision: 6,
      pipelines: [{ ...draft[0], processors: stored.map(p => ({ ...p, fallbackSources: p.fallbackSources ?? [] })) }]
    });
    await savePipelinePolicy('blue', 5, current.pipelines);
    expect(lastBody()).toEqual({ revision: 5, pipelines: draft });
  });
  it('confirms an explicit auto encoding when the server omits its default fields', async () => {
    const processors: FieldRemapper[] = [{ type: 'span_remapper', source: 'id', format: 'auto' }];
    const draft = [{ name: 'ids', enabled: true, query: '*', processors }];
    reply({
      ...policy,
      revision: 6,
      pipelines: [{ ...draft[0], processors: [{ type: 'span_remapper', source: 'id' }] }]
    });
    const saved = await savePipelinePolicy('blue', 5, draft);
    expect(saved.pipelines).toEqual(draft);
    expect(lastBody()).toEqual({ revision: 5, pipelines: draft });
  });
  it('round-trips a mixed policy when the server omits a false calculation option', async () => {
    const service = { type: 'service_remapper', source: 'Workload', fallbackSources: ['service.id'] };
    const formula = { type: 'arithmetic', expression: '(order.id - 9007199254740993) / 3', target: 'difference' };
    const builder = {
      type: 'string_builder',
      template: 'Order  %{order.id}\n%{receipt.entries.item}',
      target: 'receipt'
    };
    const defaults = {
      source: null,
      format: null,
      fallbackSources: null,
      preserveSource: false,
      overrideTarget: false
    };
    const row = { name: 'receipt', query: '*', enabled: true };
    const stored = [
      { ...row, processors: [service, { ...defaults, ...formula }, { ...defaults, ...builder, replaceMissing: true }] }
    ];
    const expected = [
      { ...row, processors: [service, { ...formula, replaceMissing: false }, { ...builder, replaceMissing: true }] }
    ];
    reply({ ...policy, pipelines: stored });
    const current = await loadPipelinePolicy('blue', signal);
    expect(current.pipelines).toEqual(expected);
    reply({ workspace: 'blue', steps: [{ name: row.name, enabled: true, matched: 1, changed: 1 }], output });
    await previewPipelines('blue', current.pipelines, sample);
    expect(lastBody()).toEqual({ pipelines: expected, sample });
    reply({ ...policy, revision: 6, pipelines: stored });
    const saved = await savePipelinePolicy('blue', 5, current.pipelines);
    expect(saved.pipelines).toEqual(expected);
    expect(lastBody()).toEqual({ revision: 5, pipelines: expected });
  });
  it('rejects unsupported types and malformed fallback lists in a stored policy', async () => {
    for (const processor of [
      { type: 'unrecognized_processor', source: 'origin' },
      { type: 'span_remapper', source: 'origin', fallbackSources: 'second,third' },
      { type: 'trace_remapper', source: 'origin', format: 'integer' }
    ]) {
      reply({ ...policy, pipelines: [{ ...pipelines[0], processors: [processor] }] });
      await expect(loadPipelinePolicy('blue', signal)).rejects.toThrow();
    }
  });
  it('refuses a response from another workspace on all three operations', async () => {
    reply({ ...policy, workspace: 'red' });
    await expect(loadPipelinePolicy('blue', signal)).rejects.toThrow('workspace');
    reply({ ...policy, workspace: 'red' });
    await expect(savePipelinePolicy('blue', 4, pipelines)).rejects.toThrow('workspace');
    reply({ workspace: 'red', steps, output });
    await expect(previewPipelines('blue', pipelines, sample)).rejects.toThrow('workspace');
  });
  it('checks save acknowledgments and correlates preview counts with the submitted order', async () => {
    reply(policy);
    await expect(savePipelinePolicy('blue', 3, pipelines)).rejects.toThrow('save');
    reply({ ...policy, pipelines: [...pipelines].reverse() });
    await expect(savePipelinePolicy('blue', 4, pipelines)).rejects.toThrow('save');
    reply({ workspace: 'blue', steps: [...steps].reverse(), output });
    await expect(previewPipelines('blue', pipelines, sample)).rejects.toThrow('steps');
    reply({ workspace: 'blue', steps: [{ ...steps[0], matched: Number.MAX_SAFE_INTEGER + 1 }, steps[1]], output });
    await expect(previewPipelines('blue', pipelines, sample)).rejects.toThrow();
    reply({ ...policy, revision: Number.MAX_SAFE_INTEGER + 1 });
    await expect(loadPipelinePolicy('blue', signal)).rejects.toThrow();
  });
  it('preserves the server error codes for conflict, invalid policy and invalid sample', async () => {
    reply(null, 409, 'pipeline_revision_changed');
    await expect(savePipelinePolicy('blue', 4, pipelines)).rejects.toMatchObject({
      status: 409,
      message: 'pipeline_revision_changed'
    });
    reply(null, 400, 'invalid_log_pipeline');
    await expect(savePipelinePolicy('blue', 4, pipelines)).rejects.toMatchObject({
      status: 400,
      message: 'invalid_log_pipeline'
    });
    reply(null, 400, 'invalid_pipeline_sample');
    await expect(previewPipelines('blue', pipelines, sample)).rejects.toMatchObject({
      status: 400,
      message: 'invalid_pipeline_sample'
    });
  });
});
