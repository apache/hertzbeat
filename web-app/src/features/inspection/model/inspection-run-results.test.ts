/*
 * Licensed to the Apache Software Foundation (ASF) under one
 * or more contributor license agreements.  See the NOTICE file
 * distributed with this work for additional information
 * regarding copyright ownership.  The ASF licenses this file
 * to you under the Apache License, Version 2.0 (the
 * "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *   http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing,
 * software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied.  See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */

import { describe, expect, it } from 'vitest';

import { parseInspectionStepResults } from './inspection-run-results';

describe('inspection run step result parsing', () => {
  it('accepts Gson records with omitted nullable fields', () => {
    expect(parseInspectionStepResults('[{"index":0,"type":"assert","status":"FAILED","durationMs":3}]')).toEqual([
      { index: 0, nodeId: null, type: 'assert', status: 'FAILED', durationMs: 3, failureKind: null }
    ]);
  });

  it('rejects malformed step results instead of hiding contract errors', () => {
    expect(parseInspectionStepResults('[{"index":0,"type":"assert"}]')).toBeNull();
    expect(parseInspectionStepResults('{')).toBeNull();
  });
});
