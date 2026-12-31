/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useExploreSubmission } from './use-explore-submission';
import { TRACE_OPERATION_EMPTY, encodeTraceOperation } from '../model/explore-trace-operation';
import { traceFacetAction, traceFacetClearAction } from '../model/explore-trace-facet-action';
import { draftFromQuery } from '../model/explore-submission-model';
import { buildExplorePath, parseExploreQuery } from '../model/explore-url-model';
import { parseSavedExploreQuery } from '../model/explore-saved-query-schema';
import { exploreQueryKeys } from './explore-query-keys';
const wrapper = ({ children }: { children: ReactNode }) => <MemoryRouter>{children}</MemoryRouter>;
const query = {
  signal: 'traces' as const,
  timeRange: 'last-30m' as const,
  start: 1000,
  end: 2000,
  timeZone: 'UTC',
  attributeFilter: 'span.name=B'
};
describe('Trace operation filters', () => {
  it('activates the empty operation set only on explicit query submission', () => {
    const submit = vi.fn();
    const hook = renderHook(() => useExploreSubmission(query, submit), { wrapper });
    expect(submit).not.toHaveBeenCalled();
    act(() => hook.result.current.updateField({ field: 'query', value: 'legacy' }));
    expect(submit).not.toHaveBeenCalled();
    act(() => hook.result.current.submit());
    expect(submit).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        traceOperation: TRACE_OPERATION_EMPTY,
        query: 'legacy',
        attributeFilter: 'span.name=B'
      })
    );
  });
  it('selects exact canonical values without modifying raw expressions and clears to null marker', () => {
    const typed = { ...query, traceOperation: TRACE_OPERATION_EMPTY };
    const draft = draftFromQuery(typed);
    if (draft.signal !== 'traces') throw new Error();
    const patch = traceFacetAction(draft, typed, 'operationName', ' A\\" ');
    expect(patch?.field).toBe('traceOperation');
    expect(draft.attributeFilter).toBe('span.name=B');
    const selected = { ...draft, traceOperation: patch!.value as string };
    expect(traceFacetClearAction(selected, typed, 'operationName')).toEqual({
      field: 'traceOperation',
      value: TRACE_OPERATION_EMPTY
    });
  });
  it('retains identity on filter removal and in URL/save/history/cache identity', () => {
    const selected = encodeTraceOperation({
      contract: 'trace-operation-set/v1',
      operationSet: { match: 'exclude', values: [' A '] }
    });
    const typed = { ...query, traceOperation: selected };
    const submit = vi.fn(),
      hook = renderHook(() => useExploreSubmission(typed, submit), { wrapper });
    act(() => {
      hook.result.current.removeFilter('traceOperation');
    });
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({ traceOperation: TRACE_OPERATION_EMPTY }));
    expect(parseExploreQuery(new URL(buildExplorePath(typed), 'https://hertzbeat.local').searchParams)).toMatchObject({
      traceOperation: selected
    });
    expect(parseSavedExploreQuery(typed)).toMatchObject({ traceOperation: selected });
    expect(exploreQueryKeys.history(typed, { from: 1000, to: 2000 }, 0)).not.toEqual(
      exploreQueryKeys.history({ ...typed, traceOperation: TRACE_OPERATION_EMPTY }, { from: 1000, to: 2000 }, 0)
    );
  });
});
