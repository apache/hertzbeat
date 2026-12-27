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

const { apiFetch } = vi.hoisted(() => ({ apiFetch: vi.fn() }));
vi.mock('./http-client', () => ({ apiFetch }));

import {
  ApiMessageError,
  apiMessageDelete,
  apiMessageGet,
  apiMessagePostForm,
  apiMessagePostWithErrorEnvelope,
  apiMessagePut
} from './api-message';

describe('api message errors', () => {
  beforeEach(() => vi.clearAllMocks());

  it('keeps a revision conflict only when the PUT caller asks for the error envelope', async () => {
    const path = '/api/logs/pipelines';
    const change = { revision: 1, pipelines: [] };
    const conflict = () =>
      new Response(JSON.stringify({ code: 1, msg: 'pipeline_revision_changed', data: null }), { status: 409 });
    apiFetch.mockResolvedValueOnce(conflict()).mockResolvedValueOnce(conflict());
    await expect(apiMessagePut(path, change)).rejects.toMatchObject({ status: 409, code: undefined });
    await expect(apiMessagePut(path, change, { preserveErrorEnvelope: true })).rejects.toMatchObject({
      status: 409,
      code: 1,
      message: 'pipeline_revision_changed'
    });
    expect(apiFetch.mock.calls[1]?.[1]).not.toHaveProperty('preserveErrorEnvelope');
  });

  it('exposes the original successful envelope only to opted-in readers and writers', async () => {
    const source = '{"code":0,"data":{"order":9007199254740993}}';
    const onResponseText = vi.fn();
    for (const read of [
      () => apiMessageGet('/api/logs/list', { onResponseText }),
      () => apiMessagePostWithErrorEnvelope('/api/logs/calculated/query', {}, { onResponseText }),
      () => apiMessagePut('/api/log-findings/key', {}, { onResponseText })
    ]) {
      apiFetch.mockResolvedValueOnce(new Response(source));
      await expect(read()).resolves.toEqual({ order: 2 ** 53 });
      expect(onResponseText).toHaveBeenLastCalledWith(source);
    }
    apiFetch.mockResolvedValueOnce(new Response('{"code":409,"data":null}'));
    await expect(apiMessageGet('/api/log-findings/key', { onResponseText })).rejects.toThrow();
    expect(onResponseText).toHaveBeenCalledTimes(3);
  });

  it('preserves the backend envelope code and message', async () => {
    apiFetch.mockResolvedValue(
      new Response(
        JSON.stringify({
          code: 15,
          msg: 'Status Page Organization Not Found',
          data: null
        }),
        { status: 200 }
      )
    );

    await expect(apiMessageGet('/api/status/page/org')).rejects.toMatchObject({
      name: 'ApiMessageError',
      code: 15,
      status: 200,
      message: 'Status Page Organization Not Found'
    });
  });

  it('distinguishes HTTP and network failures from envelope failures', async () => {
    apiFetch.mockResolvedValueOnce(new Response(null, { status: 503 }));
    await expect(apiMessageGet('/api/status/page/org')).rejects.toMatchObject({
      name: 'ApiMessageError',
      code: undefined,
      status: 503
    });

    apiFetch.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    let error: unknown;
    try {
      await apiMessageGet('/api/status/page/org');
    } catch (reason) {
      error = reason;
    }
    expect(error).toBeInstanceOf(ApiMessageError);
    expect(error).toMatchObject({
      code: undefined,
      status: undefined,
      message: 'Failed to fetch'
    });
  });

  it('requests JSON explicitly from content-negotiated endpoints', async () => {
    apiFetch.mockResolvedValue(new Response(JSON.stringify({ code: 0, data: [] })));
    await apiMessageGet('/api/metrics');
    const request = apiFetch.mock.calls[0]?.[1] as RequestInit;
    expect(new Headers(request.headers).get('Accept')).toBe('application/json');
  });

  it('preserves typed GET diagnostics only when requested', async () => {
    apiFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ code: 400, msg: 'observability_query_context_invalid', data: null }), {
        status: 400
      })
    );
    await expect(apiMessageGet('/api/metrics', { preserveErrorEnvelope: true })).rejects.toMatchObject({
      status: 400,
      message: 'observability_query_context_invalid'
    });
    expect(apiFetch).toHaveBeenCalledWith('/api/metrics', { headers: expect.any(Headers) });
  });

  it('preserves an intentional backend diagnostic from a non-success response only when requested', async () => {
    apiFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ code: 15, msg: 'SNMP request timed out', data: null }), { status: 400 })
    );

    await expect(apiMessagePostWithErrorEnvelope('/api/monitor/detect', {})).rejects.toMatchObject({
      name: 'ApiMessageError',
      code: 15,
      status: 400,
      message: 'SNMP request timed out'
    });
  });

  it('preserves abort failures as the request error cause', async () => {
    const abort = new DOMException('The operation was aborted', 'AbortError');
    apiFetch.mockRejectedValueOnce(abort);

    await expect(apiMessageGet('/api/status/page/org')).rejects.toMatchObject({
      name: 'ApiMessageError',
      message: 'Request failed',
      cause: abort
    });
  });

  it('preserves conditional headers on JSON PUT and DELETE requests', async () => {
    apiFetch.mockImplementation(() => Promise.resolve(jsonResponse({ code: 0, msg: null, data: null })));

    await apiMessagePut('/conditional', { definition: 'app: custom' }, { headers: { 'If-Match': '"revision"' } });
    await apiMessageDelete('/conditional', { headers: { 'If-Match': '"revision"' } });

    const put = apiFetch.mock.calls[0]?.[1] as RequestInit;
    const remove = apiFetch.mock.calls[1]?.[1] as RequestInit;
    expect(new Headers(put.headers).get('Accept')).toBe('application/json');
    expect(new Headers(put.headers).get('Content-Type')).toBe('application/json');
    expect(new Headers(put.headers).get('If-Match')).toBe('"revision"');
    expect(new Headers(remove.headers).get('If-Match')).toBe('"revision"');
  });

  it('keeps an explicit media type and leaves the caller headers unchanged', async () => {
    apiFetch.mockResolvedValueOnce(jsonResponse({ code: 0, msg: null, data: null }));
    const headers = new Headers({ accept: 'application/vnd.test+json' });
    await apiMessagePut('/conditional', {}, { headers });
    const request = apiFetch.mock.calls[0]?.[1] as RequestInit;
    expect(new Headers(request.headers).get('Accept')).toBe('application/vnd.test+json');
    expect(headers.has('Content-Type')).toBe(false);
  });

  it('posts FormData without overriding the browser multipart boundary', async () => {
    apiFetch.mockResolvedValue(jsonResponse({ code: 0, msg: null, data: null }));
    const form = new FormData();
    form.append('name', 'audit');

    await apiMessagePostForm('/multipart', form);

    expect(apiFetch).toHaveBeenCalledWith('/multipart', expect.objectContaining({ method: 'POST', body: form }));
    const request = apiFetch.mock.calls[0]?.[1] as RequestInit;
    expect(new Headers(request.headers).has('Content-Type')).toBe(false);
    expect(new Headers(request.headers).get('Accept')).toBe('application/json');
  });

  it.each([
    ['invalid JSON', new Response('{"code":', { status: 200 })],
    ['non-object envelope', jsonResponse([])],
    ['missing data', jsonResponse({ code: 0, msg: null })],
    ['non-integer code', jsonResponse({ code: 0.5, msg: null, data: null })],
    ['invalid message', jsonResponse({ code: 0, msg: { token: 'secret' }, data: null })],
    ['extra sensitive field', jsonResponse({ code: 0, msg: null, data: null, token: 'secret' })]
  ])('maps %s to a redacted contract error', async (_label, response) => {
    apiFetch.mockResolvedValueOnce(response);

    let error: unknown;
    try {
      await apiMessageGet('/api/status/page/org');
    } catch (reason) {
      error = reason;
    }

    expect(error).toBeInstanceOf(ApiMessageError);
    expect(error).toMatchObject({
      code: undefined,
      status: 200,
      message: 'Invalid API response'
    });
    expect(String(error)).not.toContain('secret');
    expect((error as ApiMessageError).cause).toBeUndefined();
  });
});

function jsonResponse(value: unknown) {
  return new Response(JSON.stringify(value), { status: 200 });
}
