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
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { createDefaultPlanWorkflow } from '../flowgram/workflow';
import { directRecordingTargetUrl, prepareDirectRecording } from './direct-recording';
import { acceptedSuffixTargets, rejectedSuffixTargets } from './direct-recording-target-fixtures';

describe('prepareDirectRecording', () => {
  it('prepares the target without changing the original draft, node parameters or layout', () => {
    const before = { name: 'Existing unsaved name', canvas: createDefaultPlanWorkflow() };
    const check = before.canvas.nodes.find(node => node.type === 'naturalCheck')!;
    check.data = { ...check.data, prompt: 'Expected marker', modelRef: 'vision-fixture@1' };
    const frozen = structuredClone(before);
    const result = prepareDirectRecording(before, 'http://127.0.0.1:4200/.tmp/fixture.html', 'Recorded inspection');
    expect(before).toEqual(frozen);
    expect(result.before).toEqual(frozen);
    expect(result.after.name).toBe(before.name);
    expect(result.after.canvas.nodes.find(node => node.type === 'openPage')?.data?.targetUrl).toBe(
      'http://127.0.0.1:4200/.tmp/fixture.html'
    );
    expect(result.after.canvas.nodes.find(node => node.id === check.id)).toEqual(check);
    expect(result.after.canvas.edges).toEqual(before.canvas.edges);
  });

  it('names an empty new draft and refuses ambiguous or credential-bearing targets', () => {
    const before = { name: '', canvas: createDefaultPlanWorkflow() };
    expect(prepareDirectRecording(before, 'https://example.test/', 'Recorded inspection').after.name).toBe(
      'Recorded inspection'
    );
    for (const target of [
      'file:///etc/hosts',
      'https://user:private@example.test/',
      'https://example.test/#private',
      'https://example.test/callback?code=synthetic-code&state=synthetic-state'
    ])
      expect(() => prepareDirectRecording(before, target, 'Recorded inspection')).toThrow();
    before.canvas.nodes.push({ ...before.canvas.nodes[0]!, id: 'another-open' });
    expect(() => prepareDirectRecording(before, 'https://example.test/', 'Recorded inspection')).toThrow();
  });

  it.each(acceptedSuffixTargets)('keeps the literal public suffix of %s in the target', target => {
    const before = { name: '', canvas: createDefaultPlanWorkflow() };
    const result = prepareDirectRecording(before, ` ${target} `, 'Recorded inspection');
    expect(result.after.canvas.nodes.find(node => node.type === 'openPage')?.data?.targetUrl).toBe(target);
  });

  it.each(rejectedSuffixTargets)('refuses the unsafe or unbounded suffix target %j', target => {
    const before = { name: '', canvas: createDefaultPlanWorkflow() };
    expect(() => prepareDirectRecording(before, target, 'Recorded inspection')).toThrow(
      'inspection.recorder.direct.invalidTarget'
    );
  });
});

describe('directRecordingTargetUrl', () => {
  it('canonicalizes the origin and preserves the original public suffix and query order', () => {
    expect(directRecordingTargetUrl(' HTTPS://EXAMPLE.TEST:443?tab=logs&env=dev# ')).toBe(
      'https://example.test/?tab=logs&env=dev#'
    );
  });

  it('keeps the previous behavior for clean URLs, including private-looking paths and hosts', () => {
    for (const target of [
      'https://example.test',
      'http://127.0.0.1:4200/.tmp/fixture.html',
      'https://example.test/a%20b',
      'https://example.test/login',
      'https://auth.example.test/orders/auth'
    ])
      expect(directRecordingTargetUrl(target)).toBe(new URL(target).href);
    for (const target of [
      '',
      'not a url',
      'https://example.test/a%3Fcode%3Dsynthetic-code',
      'https://example.test/a%253Fcode%253Dsynthetic-code',
      'https://example.test/a%23private',
      `https://example.test/${'a'.repeat(2048)}`
    ])
      expect(directRecordingTargetUrl(target)).toBeUndefined();
  });

  it('never accepts a suffix target that the runtime public capture gate refuses', () => {
    const { publicCaptureUrl } = createRequire(resolve('package.json'))(
      '../hertzbeat-browser-runtime/src/capture-origin.mjs'
    ) as { publicCaptureUrl: (value: string, allowPublicRoute?: boolean) => boolean };
    for (const target of acceptedSuffixTargets) {
      expect(directRecordingTargetUrl(target), target).toBe(target);
      expect(publicCaptureUrl(target, true), target).toBe(true);
    }
    for (const target of rejectedSuffixTargets)
      if (directRecordingTargetUrl(target)) expect(publicCaptureUrl(target, true), target).toBe(true);
  });

  it('keeps the double-slash pathname refusal of the navigation validator', () => {
    expect(directRecordingTargetUrl('https://example.test//orders?page=1')).toBeUndefined();
  });
});
