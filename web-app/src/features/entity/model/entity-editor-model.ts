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

import {
  entityCriticalities,
  entityTypes,
  type EditableEntityDto,
  type EditableEntityInfo,
  type EntityEditorDraft,
  type EntityEditorErrors,
  type EntityEditorField,
  type EntityManagementPatch,
  type EntityManagementUpdate
} from './entity-editor-contract';

export const emptyEntityEditorDraft: EntityEditorDraft = {
  type: '',
  name: '',
  displayName: '',
  namespace: '',
  environment: '',
  owner: '',
  system: '',
  lifecycle: '',
  tier: '',
  criticality: '',
  runbook: '',
  description: '',
  labels: '',
  tags: ''
};

const optionalFields = [
  'displayName',
  'namespace',
  'environment',
  'owner',
  'system',
  'lifecycle',
  'tier',
  'criticality',
  'runbook',
  'description'
] as const;

export function entityEditorIncludesField(type: string, field: EntityEditorField, stored?: EntityEditorDraft) {
  if (stored?.type === type && stored[field]) return true;
  if (field === 'namespace' || field === 'tier') return type === 'service';
  if (field === 'lifecycle') return type === 'service' || type === 'api';
  return true;
}

export function entityEditorDraftFrom(info: EditableEntityInfo): EntityEditorDraft {
  return {
    ...emptyEntityEditorDraft,
    ...Object.fromEntries(optionalFields.map(key => [key, draftText(info[key])])),
    type: info.type,
    name: info.name,
    labels: Object.entries(info.labels ?? {})
      .map(([key, value]) => `${key}=${value}`)
      .join('\n'),
    tags: (info.tags ?? []).join(', ')
  };
}

export function validateEntityEditorDraft(draft: EntityEditorDraft): EntityEditorErrors {
  const errors: EntityEditorErrors = {};
  if (!draft.type.trim()) errors.type = 'required';
  else if (!entityTypes.includes(draft.type as (typeof entityTypes)[number])) errors.type = 'unsupported';
  if (!draft.name.trim()) errors.name = 'required';
  if (draft.criticality && !entityCriticalities.includes(draft.criticality as never))
    errors.criticality = 'unsupported';
  if (!parseLabels(draft.labels)) errors.labels = 'invalid';
  return errors;
}

export function buildEntityCreatePayload(draft: EntityEditorDraft, sourceMonitorId?: number): EditableEntityDto {
  const entity: EditableEntityInfo = { type: draft.type.trim(), name: draft.name.trim() };
  for (const field of optionalFields) {
    const value = draft[field].trim();
    if (value && entityEditorIncludesField(entity.type, field)) entity[field] = value;
  }
  if (draft.labels.trim()) entity.labels = parseLabels(draft.labels) ?? {};
  const tags = parseTags(draft.tags);
  if (tags.length) entity.tags = tags;
  // Ordinary creation delegates identity derivation to the server. Discovery
  // adds only its verified source monitor; expert evidence stays out of the form.
  const monitorBinds =
    Number.isSafeInteger(sourceMonitorId) && Number(sourceMonitorId) > 0
      ? [{ monitorId: sourceMonitorId, bindType: 'manual', bindSource: 'manual', status: 'active', score: 100 }]
      : [];
  return { entity, identities: [], monitorBinds, relations: [] };
}

export function buildEntityUpdatePayload(
  original: EditableEntityDto,
  initial: EntityEditorDraft,
  draft: EntityEditorDraft
): EntityManagementUpdate | undefined {
  const entityId = original.entity.id;
  if (!entityId) return undefined;
  const patch: EntityManagementPatch = {};
  if (initial.type !== draft.type) patch.type = draft.type.trim();
  if (initial.name !== draft.name) patch.name = draft.name.trim();
  optionalFields.forEach(key => {
    if (initial[key] !== draft[key] && entityEditorIncludesField(draft.type, key, initial))
      patch[key] = draft[key].trim() || null;
  });
  if (initial.labels !== draft.labels) patch.labels = parseLabels(draft.labels) ?? {};
  if (initial.tags !== draft.tags) patch.tags = parseTags(draft.tags);
  return Object.keys(patch).length ? { entityId, patch } : undefined;
}

export function isEntityEditorDirty(initial: EntityEditorDraft, current: EntityEditorDraft) {
  return (Object.keys(initial) as EntityEditorField[]).some(
    key => initial[key] !== current[key] && entityEditorIncludesField(current.type, key, initial)
  );
}

function parseTags(value: string) {
  return value
    .split(',')
    .map(tag => tag.trim())
    .filter(Boolean);
}

function parseLabels(value: string): Record<string, string> | undefined {
  const labels: Record<string, string> = {};
  for (const entry of value
    .split('\n')
    .map(item => item.trim())
    .filter(Boolean)) {
    const separator = entry.indexOf('=');
    if (separator <= 0) return undefined;
    const key = entry.slice(0, separator).trim();
    const item = entry.slice(separator + 1).trim();
    if (!key || !item) return undefined;
    labels[key] = item;
  }
  return labels;
}

function draftText(value: unknown) {
  return typeof value === 'string' ? value : '';
}
