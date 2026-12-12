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
import { describe, expect, it } from 'vitest';
import { ApiMessageError } from '@/core/http/api-message';
import { inspectionWriteErrorCode } from './inspection-write-error';

describe('inspection write diagnostics', () => {
  it('shows only the known validation code from a response', () => {
    expect(inspectionWriteErrorCode(new ApiMessageError('INVALID_PLAN_GRAPH: private details'))).toBe(
      'INVALID_PLAN_GRAPH'
    );
  });
  it('never echoes arbitrary server or client messages', () => {
    expect(inspectionWriteErrorCode(new ApiMessageError('sensitive payload', { status: 500 }))).toBe('HTTP_500');
    expect(inspectionWriteErrorCode(new Error('private input'))).toBe('CLIENT_CONTRACT_ERROR');
  });
  it('keeps version conflicts actionable without private response details', () => {
    expect(inspectionWriteErrorCode(new ApiMessageError('PLAN_VERSION_CONFLICT', { status: 409 }))).toBe(
      'PLAN_VERSION_CONFLICT'
    );
  });
});
