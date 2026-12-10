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
import { afterEach, expect, it, vi } from 'vitest';
import { startDirectRecording } from '../api/recording-workspace-api';
import { createDefaultPlanWorkflow } from '../flowgram/workflow';
import { rejectedSuffixTargets } from '../model/direct-recording-target-fixtures';
import { openDirectRecording } from './direct-recording-operations';

vi.mock('../api/recording-workspace-api', () => ({ startDirectRecording: vi.fn() }));

const owner = 'recorder:workspace';
function open(target: string, canvas = createDefaultPlanWorkflow(), freshCanvas?: typeof canvas) {
  const draft = { name: 'Orders', canvas };
  const options = {
    enabled: true,
    freshCanvas,
    showWorkspace: vi.fn(),
    blocked: () => false,
    viewport: () => undefined,
    snapshot: () => draft,
    replace: vi.fn(),
    adopt: vi.fn()
  };
  return openDirectRecording({
    owner,
    target,
    collector: 'collector',
    fallbackName: 'Orders',
    options,
    latest: () => ({ owner, options }),
    created: vi.fn()
  });
}

afterEach(() => {
  sessionStorage.clear();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

it.each(['https://example.test/orders?env=test#/dashboard/metrics?page=2', 'https://example.test/orders?tab=logs#'])(
  'sends the exact target in both direct-create fields: %s',
  async target => {
    vi.spyOn(window, 'open').mockReturnValue(null);
    const offline = new Error('Test transport stopped after receiving the request');
    vi.mocked(startDirectRecording).mockRejectedValueOnce(offline);
    await expect(open(target)).rejects.toBe(offline);
    const [request] = vi.mocked(startDirectRecording).mock.calls[0]!;
    expect(typeof request.clientId).toBe('string');
    expect(request.clientId === request.requestId).toBe(false);
    const canvas = createDefaultPlanWorkflow();
    const openPage = canvas.nodes.find(node => node.type === 'openPage')!;
    openPage.data = { ...openPage.data, targetUrl: target };
    expect(request).toEqual({
      requestId: expect.any(String),
      clientId: expect.stringMatching(/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i),
      targetUrl: target,
      collectorIdentity: 'collector',
      editorJson: JSON.stringify({ name: 'Orders', canvas, nodeId: '' })
    });
  }
);

it('keeps private destinations out of the create request and retained attempt', async () => {
  const popup = vi.spyOn(window, 'open').mockReturnValue(null);
  for (const target of rejectedSuffixTargets)
    await expect(open(target)).rejects.toThrow('inspection.recorder.direct.invalidTarget');
  expect(startDirectRecording).not.toHaveBeenCalled();
  expect(popup).not.toHaveBeenCalled();
  expect(sessionStorage.length).toBe(0);
});

it.each(['fresh', 'historical', 'custom'])(
  'initializes only a fresh direct recording; preserves the %s source graph',
  async kind => {
    const template = createDefaultPlanWorkflow('linear');
    const canvas = structuredClone(template);
    const ready = canvas.nodes.find(node => node.type === 'pageReady')!;
    if (kind === 'custom') {
      ready.data = {
        ...ready.data,
        readySelector: '#cart',
        readyText: 'Cart ready',
        readyRequestPath: '/cart',
        timeoutMs: 42000
      };
      canvas.nodes.push({ id: 'custom-login', type: 'signIn', data: { sessionRef: 'session', timeoutMs: 32000 } });
    }
    const original = structuredClone(canvas);
    vi.mocked(startDirectRecording).mockRejectedValueOnce(new Error('Captured request'));
    await expect(open('https://shop.example/', canvas, kind === 'historical' ? undefined : template)).rejects.toThrow(
      'Captured request'
    );
    const request = JSON.parse(vi.mocked(startDirectRecording).mock.calls[0]![0].editorJson);
    const savedReady = request.canvas.nodes.find((node: { id: string }) => node.id === ready.id);
    expect(savedReady.data).toEqual(kind === 'fresh' ? { ...ready.data, readySelector: 'body' } : ready.data);
    expect(
      request.canvas.nodes.filter((node: { type: string }) => !['openPage', 'pageReady'].includes(node.type))
    ).toEqual(canvas.nodes.filter(node => !['openPage', 'pageReady'].includes(String(node.type))));
    expect(canvas).toEqual(original);
  }
);
