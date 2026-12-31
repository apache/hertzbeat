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

import { expect, it, vi } from 'vitest';
import { apiMessageGet, apiMessagePut } from '@/core/http/api-message';
import { readFacetCatalog, saveFacetCatalog } from './log-facet-catalog-api';

vi.mock('@/core/http/api-message', () => ({ apiMessageGet: vi.fn(), apiMessagePut: vi.fn() }));
const saved = { workspaceId: 'team-a', editable: true, revision: 2, definitions: [] };

it('binds a catalog write to the workspace in which the admin opened the draft', async () => {
  vi.mocked(apiMessagePut).mockResolvedValue(saved);
  expect(await saveFacetCatalog('team-a', 1, [])).toEqual(saved);
  expect(apiMessagePut).toHaveBeenCalledWith(
    '/api/logs/facets/catalog',
    { revision: 1, definitions: [] },
    { headers: { 'X-HertzBeat-Workspace-Id': 'team-a' } }
  );
});

it('rejects a catalog from a different workspace', async () => {
  vi.mocked(apiMessageGet).mockResolvedValue(saved);
  await expect(readFacetCatalog('team-b', new AbortController().signal)).rejects.toThrow('workspace');
});

it('rejects a malformed measure returned by the catalog', async () => {
  vi.mocked(apiMessageGet).mockResolvedValue({
    ...saved,
    definitions: [
      { field: 'attribute:result', label: 'Result', group: 'HTTP', kind: 'measure', type: 'boolean', sources: [] }
    ]
  });
  await expect(readFacetCatalog('team-a', new AbortController().signal)).rejects.toThrow();
});
