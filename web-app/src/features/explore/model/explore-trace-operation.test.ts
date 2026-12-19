/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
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
import {
  encodeTraceOperation,
  parseTraceOperation,
  validOperationLiteral,
  TRACE_OPERATION_EMPTY
} from './explore-trace-operation';
import { buildSubmissionPatch, draftFromQuery } from './explore-submission-model';
import { mergeExploreQuery } from './explore-model';
import { buildExplorePath, parseExploreQuery } from './explore-url-model';
describe('Physical trace operation identity', () => {
  it('accepts exact physical literals without raw DSL quoting', () => {
    for (const value of [' ', ' a ', '__hz_exists__', 'a\\b', 'a"b\'c', 'é', 'é', '😀'])
      expect(validOperationLiteral(value)).toBe(true);
    for (const value of ['', '\u0000', '\u007f', '\ud800', 'x'.repeat(4097)])
      expect(validOperationLiteral(value)).toBe(false);
  });
  it('keeps empty identity distinct from legacy and rejects an empty values array', () => {
    expect(parseTraceOperation(TRACE_OPERATION_EMPTY)).toEqual({
      contract: 'trace-operation-set/v1',
      operationSet: null
    });
    expect(
      parseTraceOperation('{"contract":"trace-operation-set/v1","operationSet":{"match":"include","values":[]}}')
    ).toBeUndefined();
    expect(parseTraceOperation(undefined)).toBeUndefined();
  });
  it.each([['include'], { value: 'include' }, 1, true])('rejects coerced typed match %j', match => {
    expect(
      parseTraceOperation(
        JSON.stringify({ contract: 'trace-operation-set/v1', operationSet: { match, values: ['A'] } })
      )
    ).toBeUndefined();
  });
  it('activates only on Query and persists through URL', () => {
    const query = {
      signal: 'traces' as const,
      timeRange: 'last-30m' as const,
      attributeFilter: 'span.name=B',
      query: 'legacy'
    };
    expect(draftFromQuery(query)).not.toHaveProperty('traceOperation', TRACE_OPERATION_EMPTY);
    expect(buildSubmissionPatch(draftFromQuery(query))).toMatchObject({
      valid: true,
      patch: { traceOperation: undefined }
    });
    const draft = draftFromQuery(query);
    if (draft.signal !== 'traces') throw new Error();
    const result = buildSubmissionPatch({ ...draft, traceOperation: TRACE_OPERATION_EMPTY });
    expect(result.valid).toBe(true);
    if (!result.valid) return;
    expect(result.patch.traceOperation).toBe(TRACE_OPERATION_EMPTY);
    const route = buildExplorePath(mergeExploreQuery(query, result.patch));
    expect(parseExploreQuery(new URL(route, 'https://hertzbeat.local').searchParams)).toMatchObject({
      traceOperation: TRACE_OPERATION_EMPTY,
      attributeFilter: 'span.name=B',
      query: 'legacy'
    });
  });
  it('round trips exact values and enforces decoded UTF8 totals', () => {
    const state = {
      contract: 'trace-operation-set/v1' as const,
      operationSet: { match: 'exclude' as const, values: [' a ', '😀', '__hz_exists__'] }
    };
    expect(parseTraceOperation(encodeTraceOperation(state))).toEqual(state);
    expect(() =>
      encodeTraceOperation({
        ...state,
        operationSet: { match: 'include', values: Array.from({ length: 9 }, (_, i) => String(i) + 'x'.repeat(4095)) }
      })
    ).toThrow();
  });
});
