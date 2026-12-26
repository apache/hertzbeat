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

import { skipToken, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { App } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';

import { confirmUnsavedNavigation } from '@/shared/navigation/confirm-unsaved-navigation';

import { classifyEntityDetailError } from '../api/entity-api';
import {
  classifyEntityWriteError,
  loadEditableEntity,
  loadEntityCatalogSuggestions,
  saveEntityManagement,
  createEditableEntity
} from '../api/entity-editor-api';
import type {
  EditableEntityDto,
  EntityEditorDraft,
  EntityEditorField,
  EntityManagementUpdate
} from '../model/entity-editor-contract';
import {
  buildEntityCreatePayload,
  buildEntityUpdatePayload,
  validateEntityEditorDraft
} from '../model/entity-editor-model';
import { readEntityDiscoveryCreateSource } from '../model/entity-discovery-model';
import {
  buildEntitySavedDetailPath,
  entityEditorListReturnTo,
  safeEntityEditorReturnTo
} from '../model/entity-view-model';
import { entityQueryKeys } from './entity-query-keys';
import { useEntityCapabilities, useEntityWriteBoundary } from './use-entity-capabilities';
import { useEntityEditorDraft } from './use-entity-editor-draft';

export function useEntityEditorController(mode: 'new' | 'edit') {
  const { t } = useTranslation();
  const { modal } = App.useApp();
  const navigate = useNavigate();
  const client = useQueryClient();
  const { entityId } = useParams();
  const [params] = useSearchParams();
  const id = mode === 'edit' ? parseEntityId(entityId) : undefined;
  const createSource = mode === 'new' ? readEntityDiscoveryCreateSource(params) : undefined;
  const { canWrite } = useEntityCapabilities();
  const { detail, suggestions } = useEditorResources(mode, id, canWrite);
  const { initial, state, setDraft, clearDraft, hydrated } = useEntityEditorDraft(detail.data, createSource);
  const [errors, setErrors] = useState<ReturnType<typeof validateEntityEditorDraft>>({});
  const cancelTarget = safeEntityEditorReturnTo(params.get('returnTo'), id);
  const listReturnTo = entityEditorListReturnTo(cancelTarget);
  const write = useEntityWriteBoundary(canWrite, () => {
    clearDraft();
    setErrors({});
  });
  const save = useEntityEditorSave(mode, client, navigate, listReturnTo, write);
  const change = (field: EntityEditorField, value: string) => {
    if (!canWrite || save.isPending) return;
    setDraft(current => ({ ...current, [field]: value }));
    setErrors(current => withoutEditorError(current, field));
    save.reset();
  };
  const submit = () => {
    const owner = write.admit();
    if (owner === undefined) return;
    const nextErrors = validateEntityEditorDraft(state.draft);
    setErrors(nextErrors);
    if (Object.values(nextErrors).some(Boolean)) return nextErrors;
    if (save.isPending) return;
    const request = buildEditorSaveRequest(mode, state.draft, createSource, detail.data, initial);
    if (request && write.current(owner)) save.mutate({ request, owner });
  };
  const cancel = () => {
    const owner = write.admit();
    if (owner === undefined || save.isPending) return;
    if (!state.dirty) return void navigate(cancelTarget);
    confirmUnsavedNavigation(modal, t, () => {
      if (write.current(owner)) void navigate(cancelTarget);
    });
  };
  return {
    state: {
      mode,
      evidence: resolveEditorEvidence(canWrite, mode, id, detail.isPending, detail.error, detail.data, hydrated),
      suggestions: resolveSuggestions(suggestions.error, suggestions.data),
      ...state,
      errors,
      saving: save.isPending,
      ...(save.error && !(save.error instanceof RetiredEntityWriteError)
        ? { saveFailure: classifyEntityWriteError(save.error) }
        : {})
    },
    actions: { change, submit, cancel }
  };
}

function useEntityEditorSave(
  mode: 'new' | 'edit',
  client: ReturnType<typeof useQueryClient>,
  navigate: ReturnType<typeof useNavigate>,
  listReturnTo: string,
  write: ReturnType<typeof useEntityWriteBoundary>
) {
  return useMutation({
    mutationFn: ({ request, owner }: { request: EntityEditorSaveRequest; owner: number }) => {
      if (!write.current(owner)) throw new RetiredEntityWriteError();
      return request.mode === 'new' ? createEditableEntity(request.payload) : saveEntityManagement(request.update);
    },
    onSuccess: async (savedId, command) => {
      if (!write.current(command.owner)) return;
      await invalidateEntityEditorCaches(client, savedId);
      if (write.current(command.owner)) void navigate(buildEntitySavedDetailPath(savedId, listReturnTo));
    }
  });
}

function invalidateEntityEditorCaches(client: ReturnType<typeof useQueryClient>, id: number) {
  return Promise.all([
    client.invalidateQueries({ queryKey: entityQueryKeys.lists(), refetchType: 'none' }),
    client.invalidateQueries({ queryKey: entityQueryKeys.details(), refetchType: 'none' }),
    client.invalidateQueries({ queryKey: entityQueryKeys.editor(id), refetchType: 'none' })
  ]);
}

function useEditorResources(mode: 'new' | 'edit', id: number | undefined, canWrite: boolean) {
  const detail = useQuery({
    queryKey: entityQueryKeys.editor(id),
    queryFn: canWrite && mode === 'edit' && id ? ({ signal }) => loadEditableEntity(id, signal) : skipToken,
    retry: false
  });
  const suggestions = useQuery({
    queryKey: entityQueryKeys.suggestions(),
    queryFn: canWrite ? ({ signal }) => loadEntityCatalogSuggestions(signal) : skipToken,
    retry: false
  });
  return { detail, suggestions };
}

function withoutEditorError(errors: ReturnType<typeof validateEntityEditorDraft>, field: EntityEditorField) {
  const next = { ...errors };
  delete next[field];
  return next;
}

function resolveSuggestions(
  error: Error | null,
  data: Awaited<ReturnType<typeof loadEntityCatalogSuggestions>> | undefined
) {
  if (error) return { kind: 'unavailable' } as const;
  return data ? ({ kind: 'ready', value: data } as const) : ({ kind: 'loading' } as const);
}

function buildEditorSaveRequest(
  mode: 'new' | 'edit',
  draft: EntityEditorDraft,
  createSource: ReturnType<typeof readEntityDiscoveryCreateSource> | undefined,
  original: EditableEntityDto | undefined,
  initial: EntityEditorDraft
): EntityEditorSaveRequest | undefined {
  if (mode === 'new') {
    return { mode, payload: buildEntityCreatePayload(draft, createSource?.monitorId) };
  }
  const update = original ? buildEntityUpdatePayload(original, initial, draft) : undefined;
  return update ? { mode, update } : undefined;
}

function resolveEditorEvidence(
  canWrite: boolean,
  mode: 'new' | 'edit',
  id: number | undefined,
  pending: boolean,
  error: Error | null,
  data: EditableEntityDto | undefined,
  hydrated: boolean
) {
  if (!canWrite) return { kind: 'permission' } as const;
  if (mode === 'new') return { kind: 'ready' } as const;
  if (!id) return { kind: 'missing' } as const;
  if (pending) return { kind: 'loading' } as const;
  if (error) return { kind: classifyEntityDetailError(error) } as const;
  return data ? ({ kind: hydrated ? 'ready' : 'loading' } as const) : ({ kind: 'error' } as const);
}

class RetiredEntityWriteError extends Error {}

type EntityEditorSaveRequest =
  { mode: 'new'; payload: EditableEntityDto } | { mode: 'edit'; update: EntityManagementUpdate };

function parseEntityId(value: string | undefined) {
  if (!value || !/^[1-9]\d*$/.test(value)) return undefined;
  const id = Number(value);
  return Number.isSafeInteger(id) ? id : undefined;
}
