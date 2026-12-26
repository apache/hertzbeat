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
import { apiMessageGet, apiMessagePostWithErrorEnvelope, apiMessagePut } from '@/core/http/api-message';
import {
  loadIntegrationAssets,
  loadIntegrationNames,
  loadNormalizationPolicy,
  previewNormalizationPolicy,
  saveNormalizationPolicy
} from './otlp-normalization';

vi.mock('@/core/http/api-message', () => ({
  apiMessageGet: vi.fn(),
  apiMessagePostWithErrorEnvelope: vi.fn(),
  apiMessagePut: vi.fn()
}));

const policy = { revision: 10, rules: [], tagRules: [], integrationOverrides: { all: false, selected: [] } };
const count = { services: 1, resources: 2 };
const path = '/api/ingestion/otlp/normalization';
const signal = new AbortController().signal;

describe('telemetry normalization', () => {
  beforeEach(() => vi.resetAllMocks());

  it('only links monitor identifiers that the monitor route can address exactly', async () => {
    const assets = (id: string) => ({ dashboards: [], monitors: [{ id, name: 'checkout' }] });
    const selection = { baseService: 'cart', overrideService: 'gateway' };
    vi.mocked(apiMessageGet).mockResolvedValueOnce(assets('42')).mockResolvedValueOnce(assets('9007199254740993'));
    expect((await loadIntegrationAssets(selection, signal)).monitors).toEqual([{ id: 42, name: 'checkout' }]);
    await expect(loadIntegrationAssets(selection, signal)).rejects.toThrow();
  });

  it('reads and writes the workspace revision without publishing previews', async () => {
    vi.mocked(apiMessageGet).mockResolvedValue(policy);
    expect(await loadNormalizationPolicy(signal)).toEqual(policy);
    expect(apiMessageGet).toHaveBeenCalledWith(path, { signal });
    vi.mocked(apiMessagePostWithErrorEnvelope).mockResolvedValue({
      before: count,
      after: count,
      rows: [],
      truncated: true
    });
    const scope = { start: 52, end: 150, environment: 'staging', search: 'checkout' };
    expect((await previewNormalizationPolicy(scope, policy)).truncated).toBe(true);
    expect(apiMessagePostWithErrorEnvelope).toHaveBeenCalledWith(path + '/preview', { ...scope, policy });
    expect(apiMessagePut).not.toHaveBeenCalled();
    vi.mocked(apiMessagePut).mockResolvedValue({ ...policy, revision: 11 });
    expect((await saveNormalizationPolicy(policy)).revision).toBe(11);
    expect(apiMessagePut).toHaveBeenCalledWith(path, policy, { preserveErrorEnvelope: true });
  });

  it('preserves selected service pairs and rejects incomplete policy or impact data', async () => {
    const item = { baseService: 'cart&a', overrideService: 'paid + cart' };
    vi.mocked(apiMessageGet)
      .mockResolvedValueOnce({ rows: [{ ...item, spans: 3, migratedSpans: 2 }], more: false })
      .mockResolvedValueOnce({ dashboards: [], monitors: [] })
      .mockResolvedValueOnce({ revision: -1, rules: [] })
      .mockResolvedValueOnce({ rows: [{ ...item, spans: 2, migratedSpans: -1 }], more: false });
    expect((await loadIntegrationNames('page=99&start=51&end=63', 1, signal)).rows[0]).toMatchObject(item);
    expect(apiMessageGet).toHaveBeenCalledWith(path + '/integration-overrides?page=1&start=51&end=63', { signal });
    await loadIntegrationAssets(item, signal);
    expect(apiMessageGet).toHaveBeenCalledWith(
      path + '/integration-overrides/assets?baseService=cart%26a&overrideService=paid+%2B+cart',
      { signal }
    );
    await expect(loadNormalizationPolicy(signal)).rejects.toThrow();
    await expect(loadIntegrationNames('', 0, signal)).rejects.toThrow();
  });
});
