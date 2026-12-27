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

import { expect, it } from 'vitest';
import { catalogId, catalogPath, editFacet, readFacetDraft, type FacetDefinition } from './log-facet-catalog';
import { logFacetGroups } from './log-facet-groups';

const measure: FacetDefinition = {
  field: 'attribute:reply.code',
  label: 'HTTP status',
  group: 'Requests',
  kind: 'measure',
  type: 'integer',
  sources: ['attribute:edge.code', 'resource:status']
};

it('round trips event, resource and builtin paths and keeps alias precedence', () => {
  for (const id of ['attribute:reply.code', 'resource:reply.code', 'attribute:x:y', 'builtin:serviceName']) {
    expect(catalogId(catalogPath(id))).toBe(id);
  }
  expect(readFacetDraft(editFacet(measure))).toEqual(measure);
  for (const patch of [
    { type: 'string' as const },
    { field: 'resource:code' },
    { sources: '@reply.code' },
    { sources: 'builtin:serviceName' },
    { sources: '@a, @a' },
    { sources: '@a, ' }
  ]) {
    expect(readFacetDraft({ ...editFacet(measure), ...patch })).toBeUndefined();
  }
});

it('groups shared definitions by label, retaining raw names and private pins', () => {
  const options = [
    { value: measure.field, label: 'HTTP status (@reply.code)' },
    { value: 'attribute:edge.code', label: '@edge.code' }
  ];
  const pinned = [{ id: 'attribute:edge.code', label: '@edge.code', removable: true }];
  const groups = logFacetGroups(options, [], pinned, [measure], []);
  expect(groups.grouped.get('Requests')).toEqual([{ id: measure.field, label: options[0]!.label }]);
  expect(groups.primary).toEqual(pinned);
  expect(logFacetGroups(options, [], pinned, [measure], [measure.field]).grouped.size).toBe(0);
});
