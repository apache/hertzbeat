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
import { recordingExecutorReason } from './recording-executor-reason';

it('identifies unavailable server-side browser network protection', () => {
  expect(recordingExecutorReason('BROWSER_EGRESS_UNSUPPORTED_PLATFORM')).toEqual({
    key: 'inspection.recorder.direct.egressUnsupportedPlatform',
    code: 'BROWSER_EGRESS_UNSUPPORTED_PLATFORM'
  });
});

it('keeps safe future error enums diagnosable without rendering arbitrary payloads', () => {
  expect(recordingExecutorReason('BROWSER_EGRESS_UNVERIFIED')).toEqual({
    key: 'inspection.recorder.direct.egressUnverified',
    code: 'BROWSER_EGRESS_UNVERIFIED'
  });
  expect(recordingExecutorReason('FUTURE_RUNTIME_FAILURE')).toEqual({
    key: 'inspection.recorder.direct.probeFailed',
    code: 'FUTURE_RUNTIME_FAILURE'
  });
  for (const value of [
    undefined,
    null,
    '',
    'unexpected private text',
    'A'.repeat(65),
    '<script>',
    'FAIL\nSECRET',
    'FAIL\n'
  ])
    expect(recordingExecutorReason(value)).toEqual({ key: 'inspection.recorder.direct.probeUnavailable' });
});
