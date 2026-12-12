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
import { expect, it } from 'vitest';
import { insertRecording } from './browser-recording';
import { undoAuthoring, type AuthoringDraft } from './authoring';
import { compileGraphDefinition } from '../flowgram/graph-definition';
import { parseRecordedSteps } from '../api/browser-workspace-api';
const base = {
  name: 'Fixture',
  canvas: {
    nodes: [
      { id: 'open', type: 'openPage', data: { targetUrl: 'http://127.0.0.1:8080' } },
      { id: 'ready', type: 'pageReady', data: { readyText: 'Ready' } },
      { id: 'check', type: 'naturalCheck', data: { prompt: 'Count 1', modelProfile: 'fixture' } }
    ],
    edges: [
      { sourceNodeID: 'open', targetNodeID: 'ready' },
      { sourceNodeID: 'ready', targetNodeID: 'check' }
    ]
  }
};
it('inserts all recorded taps in order, compiles and supports exact undo', () => {
  const transaction = insertRecording(
    base,
    base,
    [
      { type: 'tap', target: 'Increment' },
      { type: 'tap', target: 'Next' }
    ],
    'check',
    'recording'
  );
  const serialized = JSON.stringify(compileGraphDefinition(transaction.after.canvas));
  expect(serialized).toContain('Increment');
  expect(serialized.indexOf('Increment')).toBeLessThan(serialized.indexOf('Next'));
  expect(undoAuthoring(transaction.after, transaction)).toEqual(base);
  expect(() => undoAuthoring({ ...transaction.after, name: 'Changed' }, transaction)).toThrow();
});
it('rejects changed drafts, unsupported or empty steps without partial insertion', () => {
  expect(() =>
    insertRecording({ ...base, name: 'Changed' }, base, [{ type: 'tap', target: 'Increment' }], 'check', 'id')
  ).toThrow();
  for (const steps of [[], [{ type: 'fill', target: 'secret' }], [{ type: 'tap', target: '' }]])
    expect(() => insertRecording(base, base, parseRecordedSteps(steps), 'check', 'id')).toThrow();
  expect(base.canvas.nodes).toHaveLength(3);
});
it('preserves authored positions and metadata when inserting a recording', () => {
  const positioned = {
    ...base,
    canvas: {
      ...base.canvas,
      nodes: base.canvas.nodes.map((node, index) => ({
        ...node,
        meta: { position: { x: 75 + index * 420, y: 140 + index * 35 }, size: { width: 250, height: 100 } }
      }))
    }
  };
  const transaction = insertRecording(
    positioned,
    positioned,
    [{ type: 'tap', target: 'Increment' }],
    'check',
    'recording'
  );
  for (const node of positioned.canvas.nodes)
    expect(transaction.after.canvas.nodes.find(item => item.id === node.id)).toEqual(node);
});

it('rejects recording import atomically when assertion, extraction or previous groups exhaust the worker budget', () => {
  for (const extra of [false, true]) {
    const draft: AuthoringDraft = structuredClone(base);
    if (extra) draft.canvas.nodes[2]!.data = { ...draft.canvas.nodes[2]!.data, extractionPrompt: 'Read count' };
    const count = extra ? 11 : 12;
    expect(() =>
      insertRecording(
        draft,
        draft,
        Array.from({ length: count }, () => ({ type: 'tap', target: 'Increment' })),
        'check',
        'recording'
      )
    ).toThrow();
    expect(draft.canvas.nodes).toHaveLength(3);
  }
});

it('rejects draft-only actions before changing the canvas', () => {
  const before = JSON.stringify(base);
  expect(() =>
    insertRecording(base, base, [{ type: 'tap', target: 'Apply', sourceOrigin: 'https://example.org' }], 'check', 'id')
  ).toThrow('inspection.recorder.draftOnly');
  expect(JSON.stringify(base)).toBe(before);
});

it('imports the resolved href of an authorized anchor click and keeps its origin decision', () => {
  const origin = 'http://127.0.0.1:8080';
  for (const [href, navigation] of [
    ['#', '/orders/items/current#'],
    ['..?page=1#', '/orders/?page=1#'],
    ['#/list?page=1', '/orders/items/current#/list?page=1'],
    ['/orders?env=test#/dashboard/metrics?page=2', '/orders?env=test#/dashboard/metrics?page=2']
  ] as const) {
    const resolved = new URL(href, `${origin}/orders/items/current`);
    const tap = {
      type: 'tap',
      target: 'Orders',
      locator: { kind: 'role', role: 'link', name: 'Orders' },
      navigation: resolved.href.slice(origin.length),
      sourceOrigin: origin,
      navigationOrigin: origin
    };
    const steps = parseRecordedSteps([tap]);
    expect(steps).toEqual([{ ...tap, navigation }]);
    expect(() => insertRecording(base, base, steps, 'check', 'recorded')).toThrow('inspection.recorder.draftOnly');
    const imported = insertRecording(base, base, steps, 'check', 'recorded', undefined, 'authorized-site-v1');
    const group = imported.after.canvas.nodes.find(node => node.id === 'recorded');
    expect(group?.data?.operations).toMatchObject([
      { kind: 'tap', navigation, sourceOrigin: origin, navigationOrigin: origin }
    ]);
    const foreign = parseRecordedSteps([{ ...tap, navigationOrigin: 'https://other.example.test' }]);
    expect(() => insertRecording(base, base, foreign, 'check', 'recorded', undefined, 'authorized-site-v1')).toThrow(
      'inspection.recorder.draftOnly'
    );
  }
});

it('imports initial-origin select but refuses foreign and unknown workflow origins', () => {
  const step = {
    type: 'select' as const,
    target: 'Region',
    value: 'North',
    locator: { kind: 'label' as const, name: 'Region' },
    sourceOrigin: 'http://127.0.0.1:8080'
  };
  expect(() => insertRecording(base, base, [step], 'check', 'select')).not.toThrow();
  expect(() =>
    insertRecording(base, base, [{ ...step, sourceOrigin: 'https://foreign.org' }], 'check', 'select')
  ).toThrow('inspection.recorder.draftOnly');
  const unknown = { ...base, canvas: { ...base.canvas, nodes: base.canvas.nodes.filter(n => n.type !== 'openPage') } };
  expect(() => insertRecording(unknown, unknown, [step], 'check', 'select')).toThrow('inspection.recorder.draftOnly');
});
