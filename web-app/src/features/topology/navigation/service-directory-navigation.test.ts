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
import { parseServicesQuery } from '@/shared/navigation/services-path';
import { parseTopologyQuery, type TopologyQuery } from '../model/topology-model';
import { mapFromDirectory, directoryFromMap } from './service-directory-navigation';

const directory = {
  start: 1700000000000,
  end: 1700003600000,
  timeZone: 'Asia/Seoul',
  environmentFilter: 'prod',
  search: 'café + payments',
  sort: 'errorCount',
  order: 'asc',
  pageIndex: 2
};
const scope: TopologyQuery = {
  sourceKind: 'otlp-trace-call',
  depth: 1,
  environment: 'prod',
  search: 'café + payments',
  window: { from: directory.start, to: directory.end },
  timeZone: directory.timeZone
};
const selected = { kind: 'edge', edgeId: 'sample-edge' } as const;
const params = (to: string) => new URL(to, 'https://hertzbeat.local').searchParams;

it('shares the committed directory filters, time and zone, keeping the page and sort local to the directory', () => {
  const map = mapFromDirectory(directory)!;
  expect(map.to).toMatch(/^\/topology\?/);
  expect(parseTopologyQuery(params(map.to))).toMatchObject(scope);
  expect(params(map.to).has('pageIndex')).toBe(false);
  expect(params(map.to).has('sort')).toBe(false);
  const list = directoryFromMap(scope, selected, map.state.serviceListSearch)!;
  expect(parseServicesQuery(params(list.to))).toMatchObject(directory);
  expect(params(mapFromDirectory(directory, list.state.serviceMapSearch)!.to).get('edgeId')).toBe(selected.edgeId);
});

it('resets just the page on changed map scope, and never revives a stale selection', () => {
  const map = mapFromDirectory({ ...directory, view: 'registered' })!;
  const list = directoryFromMap({ ...scope, environment: 'stage' }, selected, map.state.serviceListSearch)!;
  const changed = parseServicesQuery(params(list.to));
  expect(changed).toMatchObject({
    environmentFilter: 'stage',
    view: 'registered',
    order: 'asc',
    sort: directory.sort,
    search: directory.search
  });
  expect(changed.pageIndex).toBeUndefined();
  expect(params(mapFromDirectory(directory, list.state.serviceMapSearch)!.to).has('edgeId')).toBe(false);
  expect(
    params(mapFromDirectory({ ...changed, start: directory.start + 1 }, list.state.serviceMapSearch)!.to).has('edgeId')
  ).toBe(false);
});

it('keeps the resolved default time and selection on an initial map visit', () => {
  const entry = directoryFromMap({ ...scope, timeZone: 'UTC' }, { kind: 'node', nodeId: 'selected-service' })!;
  const visited = parseServicesQuery(params(entry.to));
  const map = mapFromDirectory(visited, entry.state.serviceMapSearch)!;
  expect(Object.fromEntries(params(map.to))).toMatchObject({
    nodeId: 'selected-service',
    start: String(directory.start),
    end: String(directory.end),
    timeZone: 'UTC'
  });
});

it('declines invalid scopes, ordinary topology and an out-of-range destination', () => {
  expect(mapFromDirectory({ ...directory, search: 'x'.repeat(129) })).toBeUndefined();
  expect(mapFromDirectory({ ...directory, end: directory.start })).toBeUndefined();
  expect(mapFromDirectory({ ...directory, entityId: '3' })).toBeUndefined();
  expect(directoryFromMap({ ...scope, sourceKind: 'entity-relation' }, selected)).toBeUndefined();
  expect(directoryFromMap({ ...scope, window: { from: 1, to: 86400002 } }, selected)).toBeUndefined();
  expect(directoryFromMap({ ...scope, focusEntityId: 1 }, selected)).toBeUndefined();
});

it('does not copy deep-link identity or untrusted return fields into the list', () => {
  const result = directoryFromMap(
    scope,
    selected,
    '?entityId=5&observed=true&returnTo=https://example.org&sort=invalid'
  )!;
  expect(result.to).toMatch(/^\/observability\/services\?/);
  for (const key of ['entityId', 'observed', 'returnTo', 'sort']) expect(params(result.to).has(key)).toBe(false);
});
