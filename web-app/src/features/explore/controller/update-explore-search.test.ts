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

import type { SetURLSearchParams } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { DEFAULT_LOG_ANALYSIS, encodeLogAnalysis } from '@/platform/perses';
import { exploreQueryContext } from '../model/explore-context-model';
import { exploreQueryNavigation, updateExploreSearch } from './update-explore-search';

it('commits a changed log analysis synchronously and keeps ordinary searches deferred', () => {
  const logAnalysis = encodeLogAnalysis({ ...DEFAULT_LOG_ANALYSIS, representation: 'timeseries' });
  const query = { signal: 'logs', timeRange: 'last-30m', logAnalysis } as const;
  const update = vi.fn<(path: string, immediate?: boolean) => void>();
  const { updateManualQuery } = exploreQueryNavigation(query, exploreQueryContext(query), undefined, update);
  const ranking = encodeLogAnalysis({ ...DEFAULT_LOG_ANALYSIS, representation: 'toplist' });
  updateManualQuery({ logAnalysis: ranking });
  updateManualQuery({ logAnalysis: undefined });
  updateManualQuery({ query: 'service:checkout', logAnalysis });
  updateManualQuery({ severityText: 'ERROR' });
  expect(update.mock.calls.map(([, immediate]) => immediate)).toEqual([true, true, false, false]);
});

it.each(['', '#saved-queries'])('flushes only the new analysis and preserves the logs directory %s', hash => {
  const navigate = vi.fn();
  const setSearchParams = vi.fn<SetURLSearchParams>();
  const location = { pathname: '/explore', search: '', hash, key: 'logs', state: null };
  const path = '/explore?signal=logs&logAnalysis=table';
  const search = new URLSearchParams(path.slice(path.indexOf('?') + 1));
  updateExploreSearch(path, 'logs', location, navigate, setSearchParams, true);
  updateExploreSearch(path, 'logs', location, navigate, setSearchParams);
  if (hash) {
    expect(navigate.mock.calls).toEqual(
      [{ flushSync: true }, undefined].map(options => [
        { pathname: location.pathname, search: '?' + search.toString(), hash },
        options
      ])
    );
    expect(setSearchParams).not.toHaveBeenCalled();
  } else {
    expect(setSearchParams.mock.calls).toEqual([
      [search, { flushSync: true }],
      [search, undefined]
    ]);
    expect(navigate).not.toHaveBeenCalled();
  }
});

it('preserves only the current metric session and drops it on opening a saved view', () => {
  const setSearchParams = vi.fn<SetURLSearchParams>();
  const metricSession = { owner: 'alice', id: 'one' };
  const location = { pathname: '/explore', search: '', hash: '', key: 'metrics', state: { metricSession } };
  for (const search of ['signal=metrics', 'signal=metrics&savedView=two', 'signal=logs']) {
    updateExploreSearch('/explore?' + search, 'metrics', location, vi.fn(), setSearchParams);
  }
  expect(setSearchParams.mock.calls.map(([, options]) => options)).toEqual([
    { state: { metricSession } },
    undefined,
    undefined
  ]);
});
