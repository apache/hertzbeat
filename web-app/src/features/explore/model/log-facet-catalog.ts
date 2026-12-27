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

import { logFacetFieldSchema, type LogFacetField } from '@/shared/log-field';

export const facetKinds = ['dimension', 'measure'] as const;
export const facetTypes = ['string', 'integer', 'double', 'boolean'] as const;
export type FacetDefinition = {
  field: string;
  label: string;
  group: string;
  kind: (typeof facetKinds)[number];
  type: (typeof facetTypes)[number];
  sources: string[];
};
export type WorkspaceFacetCatalog = {
  workspaceId: string;
  editable: boolean;
  revision: number;
  definitions: FacetDefinition[];
};
export type FacetDraft = Omit<FacetDefinition, 'sources'> & { sources: string };

export function catalogField(id: string): LogFacetField | undefined {
  const colon = id.indexOf(':');
  const result = logFacetFieldSchema.safeParse({ id, source: id.slice(0, colon), key: id.slice(colon + 1) });
  return result.success ? result.data : undefined;
}
export function catalogPath(id: string) {
  if (id.startsWith('attribute:')) return '@' + id.slice(10);
  return id.replace('resource:', 'resource.');
}
export function catalogId(path: string) {
  if (path.startsWith('@')) return 'attribute:' + path.slice(1);
  return path.replace(/^resource\./u, 'resource:');
}

export function validFacetDefinition(def: FacetDefinition) {
  const { field, group, label, sources, kind, type } = def;
  return (
    [group, label].every(name => name.length > 0 && name.length <= 80 && name === name.trim()) &&
    catalogField(field) !== undefined &&
    (kind !== 'measure' || type === 'double' || type === 'integer') &&
    (!field.startsWith('builtin:') || type === 'string') &&
    (sources.length === 0 || field.startsWith('attribute:')) &&
    sources.length <= 16 &&
    sources.every(source => source !== field && !source.startsWith('builtin:') && catalogField(source) !== undefined) &&
    new Set(sources).size === sources.length
  );
}

export function editFacet(def?: FacetDefinition): FacetDraft {
  return def
    ? { ...def, field: catalogPath(def.field), sources: def.sources.map(catalogPath).join(', ') }
    : { field: '', label: '', group: '', kind: 'dimension', type: 'string', sources: '' };
}
export function readFacetDraft(draft: FacetDraft): FacetDefinition | undefined {
  const sources = draft.sources.trim() ? draft.sources.split(',').map(s => catalogId(s.trim())) : [];
  const value = {
    ...draft,
    field: catalogId(draft.field.trim()),
    label: draft.label.trim(),
    group: draft.group.trim(),
    sources
  };
  return validFacetDefinition(value) ? value : undefined;
}
