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
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import { recordedStepSchema } from './browser-action-schema';
import { acceptedBusinessPaths, rejectedBusinessPaths } from '../model/direct-recording-target-fixtures';

const frames = [
  { kind: 'id', name: 'embedded' },
  { kind: 'title', name: 'Checkout' },
  { kind: 'testId', name: 'payment' }
];
const locator = { kind: 'testId', name: 'Control', frames };
const actions = [
  { type: 'tap', target: 'Control', locator, navigation: '/next' },
  { type: 'input', target: 'Control', locator, value: 'ordinary' },
  { type: 'select', target: 'Control', locator, value: 'second' },
  { type: 'check', target: 'Control', locator, checked: false },
  { type: 'scroll', target: 'Page', locator: { kind: 'page', name: 'Page', frames }, x: 0, y: 325.5 },
  { type: 'key', target: 'Control', locator, key: 'Enter', navigation: '/search' },
  { type: 'drag', target: 'Control', locator, dx: -24.5, dy: 18 },
  { type: 'dragdrop', target: 'Control', locator, destination: { kind: 'id', name: 'Drop zone', frames } },
  { type: 'navigate', target: '/finish' }
];

it('accepts every runtime semantic action without stripping action or frame fields', () => {
  const runtime = createRequire(resolve('package.json'))('../hertzbeat-browser-runtime/src/semantic-step.mjs') as {
    semanticStep: (step: unknown) => unknown;
  };
  for (const action of actions) expect(recordedStepSchema.parse(runtime.semanticStep(action))).toEqual(action);
  for (const role of ['button', 'link', 'checkbox', 'radio', 'combobox']) {
    const action = { type: 'tap', target: 'Control', locator: { kind: 'role', name: 'Control', role, frames } };
    expect(recordedStepSchema.parse(runtime.semanticStep(action))).toEqual(action);
  }
});

it.each([
  { ...actions[2], value: 'x'.repeat(501) },
  { type: 'select', target: 'Account', locator: { kind: 'label', name: 'Account' }, value: 'private fixture' },
  { ...actions[3], checked: 'false' },
  { ...actions[4], y: -1 },
  { ...actions[4], x: 1_000_001 },
  { ...actions[5], key: 'Escape' },
  { ...actions[6], dx: 4097 },
  { ...actions[7], destination: { kind: 'css', name: '#drop' } },
  { ...actions[0], locator: { ...locator, frames: [] } },
  { ...actions[0], locator: { ...locator, frames: Array.from({ length: 4 }, () => frames[0]) } },
  { ...actions[0], locator: { ...locator, frames: [{ kind: 'css', name: '#frame' }] } },
  { ...actions[0], locator: { ...locator, frames: [{ ...frames[0], url: 'https://foreign.invalid/' }] } },
  { ...actions[0], locator: { kind: 'page', name: 'Different' }, target: 'Different' },
  { ...actions[0], sourceCode: 'unsupported' },
  { ...actions[0], type: 'unknown' }
])('rejects malformed action or frame semantics atomically: %j', action => {
  expect(recordedStepSchema.safeParse(action).success).toBe(false);
});

it.each([
  'https://identity.invalid/callback?code=synthetic-code',
  '//identity.invalid/#synthetic-token',
  '/callback?state=synthetic-state',
  'https%253A%252F%252Fidentity.invalid%252Fcallback%253Fcode%253Dsynthetic-code',
  'https://identity.invalid/?state=%invalid'
])('excludes callback parameters from every recorded string and local recovery input: %s', value => {
  const label = { kind: 'label', name: 'Note' };
  for (const action of [
    { type: 'tap', target: value },
    { type: 'tap', target: value, locator: { kind: 'id', name: value } },
    { type: 'input', target: 'Note', locator: label, value },
    { type: 'select', target: 'Note', locator: label, value },
    { type: 'tap', target: 'Apply', locator: { kind: 'id', name: 'Apply', frames: [{ kind: 'title', name: value }] } },
    {
      type: 'dragdrop',
      target: 'Apply',
      locator: { kind: 'id', name: 'Apply' },
      destination: { kind: 'id', name: value }
    }
  ])
    expect(recordedStepSchema.safeParse(action).success).toBe(false);
});

it('keeps ordinary punctuation, Unicode labels and queryless destinations available', () => {
  for (const target of ['Why?', 'Step #1', 'https://example.invalid/page', '/workspace'])
    expect(recordedStepSchema.safeParse({ type: 'tap', target }).success).toBe(true);
});
it.each(['/callback%3Fopaque%3Dsynthetic', '/callback%2523synthetic'])(
  'rejects encoded URL parameters in explicit navigation: %s',
  path => {
    expect(recordedStepSchema.safeParse({ type: 'navigate', target: path }).success).toBe(false);
    expect(
      recordedStepSchema.safeParse({
        type: 'tap',
        target: 'Next',
        locator: { kind: 'id', name: 'Next' },
        navigation: path
      }).success
    ).toBe(false);
  }
);

it('retains canonical cross-origin step provenance and rejects credential-bearing origins', () => {
  const step = {
    type: 'tap',
    target: 'Control',
    locator,
    sourceOrigin: 'https://example.org',
    navigation: '/next',
    navigationOrigin: 'https://example.net'
  };
  expect(recordedStepSchema.parse(step)).toEqual(step);
  for (const sourceOrigin of [
    'https://user:secret@example.org',
    'https://example.org/',
    'https://example.org:443',
    'https://example.org?q=secret',
    'file://example.org'
  ]) {
    expect(recordedStepSchema.safeParse({ ...step, sourceOrigin }).success).toBe(false);
  }
  expect(
    recordedStepSchema.safeParse({ type: 'tap', target: 'Control', locator, navigationOrigin: 'https://example.net' })
      .success
  ).toBe(false);
});

const runtimeSemanticStep = () =>
  (
    createRequire(resolve('package.json'))('../hertzbeat-browser-runtime/src/semantic-step.mjs') as {
      semanticStep: (step: unknown) => unknown;
    }
  ).semanticStep;
const navigationActions = (navigation: string) => [
  { type: 'navigate', target: navigation },
  { type: 'tap', target: 'Control', locator, navigation },
  { type: 'key', target: 'Control', locator, key: 'Enter', navigation }
];

it.each(acceptedBusinessPaths)('round-trips the public destination in tap, key and navigate steps: %s', navigation => {
  for (const action of navigationActions(navigation)) expect(recordedStepSchema.parse(action)).toEqual(action);
});

it('round-trips public business destinations from the runtime semantic recorder', () => {
  const semanticStep = runtimeSemanticStep();
  for (const path of acceptedBusinessPaths) {
    for (const action of navigationActions(path))
      expect(recordedStepSchema.parse(semanticStep(action)), path).toEqual(action);
  }
});

it.each([
  '/monitors?page=1',
  '/monitors?page=9999',
  '/monitors?page=20#/list',
  '/monitors#/overview',
  '/monitors/42#/details',
  '/authors?page=2',
  '/oauth2/clients#/list'
])('accepts the literal page and view suffix on every navigation path field like the runtime: %s', navigation => {
  const semanticStep = runtimeSemanticStep();
  for (const action of navigationActions(navigation))
    expect(recordedStepSchema.parse(semanticStep(action))).toEqual(action);
  const step = {
    type: 'tap',
    target: 'Control',
    locator,
    sourceOrigin: 'https://example.org',
    navigation,
    navigationOrigin: 'https://example.net'
  };
  expect(recordedStepSchema.parse(semanticStep(step))).toEqual(step);
});

it.each([
  '/monitors?',
  '/monitors?#/list',
  '/monitors?page=',
  '/monitors?page=0',
  '/monitors?page=01',
  '/monitors?page=10000',
  '/monitors?page=-1',
  '/monitors?page=1.5',
  '/monitors?Page=1',
  '/monitors?PAGE=1',
  '/monitors?page=1&page=2',
  '/monitors?page=1&q=x',
  '/monitors?q=x&page=1',
  '/monitors?page=1#/list#/details',
  '/monitors#/List',
  '/monitors#overview',
  '/monitors#/settings',
  '/monitors#/overview/',
  '/monitors?page=%31',
  '/monitors?page=1%23/list',
  '/monitors%3Fpage%3D1',
  '/monitors?page=1 ',
  '/monitors?page=1\n',
  '/a%20b?page=1',
  '/a%2Fb#/list',
  '/login?page=1',
  '/Sign-In#/list',
  '/account/sign_in?page=2',
  '/account/signin#/overview',
  '/oauth/clients?page=1',
  '/apps/authorize#/details',
  '/sso.callback?page=1',
  '/api/OTP#/overview',
  '/settings/password?page=3',
  '/auth-logout#/list',
  '/user/auth?page=1#/list',
  '//user:secret@example.org/monitors?page=1',
  'https://user:secret@example.org/monitors?page=1',
  'https://example.org/monitors?page=1',
  'monitors?page=1',
  '?page=1',
  '#/list',
  ...rejectedBusinessPaths
])('rejects unknown, empty, mixed, encoded, private or credential-bearing navigation suffixes: %j', navigation => {
  for (const action of navigationActions(navigation)) expect(recordedStepSchema.safeParse(action).success).toBe(false);
});

it('keeps queryless canonical navigation paths unchanged by the suffix rules', () => {
  const semanticStep = runtimeSemanticStep();
  for (const navigation of ['/next', '/workspace/monitors/42'])
    for (const action of navigationActions(navigation))
      expect(recordedStepSchema.parse(semanticStep(action))).toEqual(action);
});
