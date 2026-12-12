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
import { recordingHasDraftOnlySteps, recordingCanvasOrigin } from './recording-replay-support';
import { parseRecordedSteps } from '../api/browser-workspace-api';
it('blocks origin-aware trusted actions while preserving legacy steps and safe primitives', () => {
  const locator = { kind: 'label', name: 'Control' };
  for (const action of [
    { type: 'tap' },
    { type: 'input', value: 'text' },
    { type: 'check', checked: true },
    { type: 'key', key: 'Enter' },
    { type: 'drag', dx: 1, dy: 2 },
    { type: 'dragdrop', destination: locator }
  ]) {
    const step = { ...action, target: 'Control', locator };
    expect(recordingHasDraftOnlySteps(parseRecordedSteps([step]))).toBe(false);
    expect(recordingHasDraftOnlySteps(parseRecordedSteps([{ ...step, sourceOrigin: 'https://example.org' }]))).toBe(
      true
    );
  }
  for (const action of [
    { type: 'navigate', target: '/next', navigationOrigin: 'https://example.org' },
    { type: 'scroll', target: 'Page', x: 0, y: 10, locator: { kind: 'page', name: 'Page' } },
    { type: 'select', target: 'Control', value: 'Option', locator }
  ])
    expect(
      recordingHasDraftOnlySteps(
        parseRecordedSteps([{ ...action, sourceOrigin: 'https://example.org' }]),
        false,
        'https://example.org'
      )
    ).toBe(false);
});

it('fails closed for missing provenance on latched drafts', () => {
  expect(recordingHasDraftOnlySteps([{ type: 'tap', target: 'Apply' }], true)).toBe(true);
  expect(recordingHasDraftOnlySteps([{ type: 'navigate', target: '/' }], true)).toBe(true);
  expect(recordingHasDraftOnlySteps([], true)).toBe(false);
});

it('requires independent initial origin for tagged select, preserving legacy and safe primitives', () => {
  const select = {
    type: 'select' as const,
    target: 'Region',
    value: 'North',
    locator: { kind: 'label' as const, name: 'Region' }
  };
  for (const initial of [undefined, '', 'https://other.org', 'file:///tmp', 'https://user@example.org']) {
    expect(recordingHasDraftOnlySteps([{ ...select, sourceOrigin: 'https://example.org' }], false, initial)).toBe(true);
    expect(recordingHasDraftOnlySteps([select], false, initial)).toBe(false);
  }
  expect(
    recordingHasDraftOnlySteps(
      [{ ...select, sourceOrigin: 'https://example.org' }],
      true,
      'HTTPS://EXAMPLE.ORG:443/path'
    )
  ).toBe(false);
  expect(recordingHasDraftOnlySteps([select], true, 'https://example.org')).toBe(true);
});
it('derives only one unambiguous HTTP workflow target, never an action origin', () => {
  const node = { id: 'open', type: 'openPage', data: { targetUrl: 'HTTPS://EXAMPLE.ORG:443/path' } };
  expect(recordingCanvasOrigin({ nodes: [node], edges: [] })).toBe('https://example.org');
  expect(recordingCanvasOrigin({ nodes: [], edges: [] })).toBeUndefined();
  expect(recordingCanvasOrigin({ nodes: [node, { ...node, id: 'other' }], edges: [] })).toBeUndefined();
  for (const targetUrl of ['file:///tmp', 'https://u:p@example.org', 'bad', 'https://example.org:99999'])
    expect(recordingCanvasOrigin({ nodes: [{ ...node, data: { targetUrl } }], edges: [] })).toBeUndefined();
});

it('requires explicit authorized profile and initial origin for ordinary actions', () => {
  for (const type of ['tap', 'input', 'check'] as const) {
    const step = {
      locator: { kind: 'label' as const, name: 'Search' },
      type,
      target: 'Search',
      value: 'sample',
      checked: true,
      sourceOrigin: 'https://example.org'
    };
    expect(recordingHasDraftOnlySteps([step], true, 'https://example.org', 'authorized-site-v1')).toBe(false);
    expect(recordingHasDraftOnlySteps([step], true, 'https://foreign.org', 'authorized-site-v1')).toBe(true);
    expect(recordingHasDraftOnlySteps([step], true, undefined, 'authorized-site-v1')).toBe(true);
    expect(recordingHasDraftOnlySteps([step], true, 'https://example.org')).toBe(true);
  }
  expect(
    recordingHasDraftOnlySteps(
      [
        {
          type: 'input',
          locator: { kind: 'label', name: 'Password' },
          target: 'Password',
          value: 'x',
          sourceOrigin: 'https://example.org'
        }
      ],
      true,
      'https://example.org',
      'authorized-site-v1'
    )
  ).toBe(true);
  expect(
    recordingHasDraftOnlySteps(
      [
        {
          type: 'key',
          locator: { kind: 'label', name: 'Search' },
          target: 'Search',
          key: 'Enter',
          sourceOrigin: 'https://example.org'
        }
      ],
      true,
      'https://example.org',
      'authorized-site-v1'
    )
  ).toBe(true);
});

it('adds only main-frame initial-origin coordinate drag under the explicit ordinary profile', () => {
  const step = {
    type: 'drag' as const,
    target: 'leftitem-1',
    dx: 0,
    dy: 120,
    locator: { kind: 'id' as const, name: 'leftitem-1' },
    sourceOrigin: 'https://www.selenium.dev'
  };
  expect(recordingHasDraftOnlySteps([step], true, step.sourceOrigin, 'authorized-site-v1')).toBe(false);
  expect(recordingHasDraftOnlySteps([step], true, step.sourceOrigin)).toBe(true);
  for (const origin of [undefined, 'https://other.invalid'])
    expect(recordingHasDraftOnlySteps([step], true, origin, 'authorized-site-v1')).toBe(true);
  const framed = { ...step, locator: { ...step.locator, frames: [{ kind: 'id' as const, name: 'frame' }] } };
  expect(recordingHasDraftOnlySteps([framed], true, step.sourceOrigin, 'authorized-site-v1')).toBe(true);
  const drop = {
    type: 'dragdrop' as const,
    target: step.target,
    locator: step.locator,
    destination: { kind: 'id' as const, name: 'leftitem-4' },
    sourceOrigin: step.sourceOrigin
  };
  expect(recordingHasDraftOnlySteps([drop], true, step.sourceOrigin, 'authorized-site-v1')).toBe(true);
  const legacy = { type: step.type, target: step.target, locator: step.locator, dx: step.dx, dy: step.dy };
  expect(recordingHasDraftOnlySteps([legacy], false)).toBe(false);
  expect(recordingHasDraftOnlySteps([legacy], true, step.sourceOrigin, 'authorized-site-v1')).toBe(true);
});
