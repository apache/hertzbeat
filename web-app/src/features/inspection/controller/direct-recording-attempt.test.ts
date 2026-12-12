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
import { beforeEach, describe, expect, it } from 'vitest';
import { createDefaultPlanWorkflow } from '../flowgram/workflow';
import { prepareDirectRecording } from '../model/direct-recording';
import { acceptedSuffixTargets, rejectedSuffixTargets } from '../model/direct-recording-target-fixtures';
import {
  clearDirectAttempt,
  invalidDirectAttempt,
  readDirectAttempt,
  storeDirectAttempt,
  type DirectRecordingAttempt
} from './direct-recording-attempt';

const owner = 'alice:workspace-a';
const key = `inspection-direct-recording:${owner}`;
const attempt = (targetUrl: string): DirectRecordingAttempt => ({
  owner,
  before: 'signature',
  input: {
    requestId: '11111111-1111-4111-8111-111111111111',
    targetUrl,
    collectorIdentity: 'main-default-collector',
    editorJson: JSON.stringify({ name: '', canvas: createDefaultPlanWorkflow() })
  }
});
const accepted = (target: string) => {
  try {
    prepareDirectRecording({ name: '', canvas: createDefaultPlanWorkflow() }, target, 'Recorded inspection');
    return true;
  } catch {
    return false;
  }
};

beforeEach(() => sessionStorage.clear());

describe('retained direct recording attempt', () => {
  it.each(acceptedSuffixTargets)('retains and restores the exact suffix target %s', target => {
    storeDirectAttempt(attempt(target));
    expect(readDirectAttempt(owner)?.input.targetUrl).toBe(target);
    expect(invalidDirectAttempt(owner)).toBe(false);
    clearDirectAttempt(owner);
    expect(sessionStorage.getItem(key)).toBeNull();
  });

  it.each(rejectedSuffixTargets)('refuses to retain or restore the unsafe suffix target %j', target => {
    expect(() => storeDirectAttempt(attempt(target))).toThrow('inspection.recorder.storageFailed');
    expect(sessionStorage.getItem(key)).toBeNull();
    sessionStorage.setItem(key, JSON.stringify(attempt(target)));
    expect(readDirectAttempt(owner)).toBeUndefined();
    expect(invalidDirectAttempt(owner)).toBe(true);
  });

  it('uses the same target contract as the entry form for clean, credentialed and malformed targets', () => {
    for (const target of [
      'https://example.test/',
      'http://127.0.0.1:4200/.tmp/fixture.html',
      'https://example.test/login',
      'https://user:synthetic@example.test/',
      'https://user@example.test/',
      'https://example.test/callback?code=synthetic-code&state=synthetic-state',
      'https://example.test/#private',
      'https://example.test/a%3Fcode%3Dsynthetic-code',
      'file:///etc/hosts',
      'example.test',
      ''
    ]) {
      const stored = (() => {
        try {
          storeDirectAttempt(attempt(target));
          return true;
        } catch {
          return false;
        }
      })();
      expect(stored, target).toBe(accepted(target) && new URL(target, 'http://invalid.test').href === target);
      sessionStorage.clear();
    }
  });

  it('refuses a stored target that is not the canonical form the entry form produces', () => {
    for (const target of ['https://example.test', ' https://example.test/ ', 'HTTPS://EXAMPLE.TEST/'])
      expect(() => storeDirectAttempt(attempt(target))).toThrow('inspection.recorder.storageFailed');
  });
});
