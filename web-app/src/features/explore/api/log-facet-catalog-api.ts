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

import { z } from 'zod';
import { apiMessageGet, apiMessagePut } from '@/core/http/api-message';
import {
  facetKinds,
  facetTypes,
  validFacetDefinition,
  type FacetDefinition,
  type WorkspaceFacetCatalog
} from '../model/log-facet-catalog';

const path = '/api/logs/facets/catalog';
const definition = z
  .object({
    field: z.string(),
    label: z.string(),
    group: z.string(),
    kind: z.enum(facetKinds),
    type: z.enum(facetTypes),
    sources: z.array(z.string()).max(16)
  })
  .refine(validFacetDefinition);
const workspaceFacetCatalog = z.object({
  workspaceId: z.string().min(1),
  editable: z.boolean(),
  revision: z.number().int().safe().nonnegative(),
  definitions: z.array(definition).max(128)
}) satisfies z.ZodType<WorkspaceFacetCatalog>;

function read(input: unknown, workspace: string) {
  const catalog = workspaceFacetCatalog.parse(input);
  if (catalog.workspaceId !== workspace) throw new Error('Unexpected facet workspace');
  return catalog;
}

export async function readFacetCatalog(workspace: string, signal: AbortSignal) {
  return read(await apiMessageGet(path, { signal }), workspace);
}
export async function saveFacetCatalog(workspace: string, revision: number, definitions: FacetDefinition[]) {
  return read(
    await apiMessagePut(path, { revision, definitions }, { headers: { 'X-HertzBeat-Workspace-Id': workspace } }),
    workspace
  );
}
