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

import { useCallback, useState } from 'react';
import { useLogPreferenceScope } from './use-log-preference-scope';
import type { LogFacetWorkspace } from '../model/explore-log-facet-workspace';
import type { LogFacetField } from '../model/explore-log-facets';
import { exploreLogPreferenceKey, type ExploreLogPreferenceScope } from '../model/explore-log-display-preferences';

const CORE_FACET_IDS = ['resource:host.name', 'builtin:serviceName', 'builtin:severityCategory'];
type StoredFacetState = {
  key: string | undefined;
  hiddenFacetIds: string[];
  addedFacetIds: string[];
  expandedFacetIds: string[];
};

function readFacetState(key: string | undefined): StoredFacetState {
  const initial = { key, hiddenFacetIds: [], addedFacetIds: [], expandedFacetIds: ['builtin:severityCategory'] };
  if (!key) return initial;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw || raw.length > 512 * 1024) return initial;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') throw new Error('invalid facet preferences');
    const value = parsed as { hiddenFacetIds?: unknown; addedFacetIds?: unknown; expandedFacetIds?: unknown };
    return {
      key,
      hiddenFacetIds: validFacetIds(value.hiddenFacetIds),
      addedFacetIds: validFacetIds(value.addedFacetIds, [], 100),
      expandedFacetIds: validFacetIds(value.expandedFacetIds, ['builtin:severityCategory'], 100)
    };
  } catch {
    return initial;
  }
}

function validFacetIds(value: unknown, fallback: string[] = [], limit?: number): string[] {
  if (!Array.isArray(value)) return fallback;
  return [
    ...new Set(value.filter((id): id is string => typeof id === 'string' && id.length > 0 && id.length <= 512))
  ].slice(0, limit);
}

function writeFacetState(state: StoredFacetState) {
  if (!state.key) return;
  try {
    window.localStorage.setItem(
      state.key,
      JSON.stringify({
        hiddenFacetIds: state.hiddenFacetIds,
        addedFacetIds: state.addedFacetIds,
        expandedFacetIds: state.expandedFacetIds
      })
    );
  } catch {
    // Keep the current visit usable when browser storage is unavailable.
  }
}

function preferenceScope(scope: ExploreLogPreferenceScope | undefined) {
  return scope ? exploreLogPreferenceKey('facets', scope) : undefined;
}

export function useLogFacetWorkspace(): LogFacetWorkspace {
  return useLogFacetSelection(preferenceScope(useLogPreferenceScope()));
}

export function useLogFacetSelection(key?: string): LogFacetWorkspace {
  const [visible, setVisible] = useState(true);
  const [coreOpen, setCoreOpen] = useState(true);
  const [availableFacetIds, setAvailable] = useState<string[]>([]);
  const [stored, setStored] = useState(() => readFacetState(key));
  if (stored.key !== key) setStored(readFacetState(key));
  const active = stored.key === key ? stored : readFacetState(key);
  const { addedFacetIds, expandedFacetIds } = active;
  const save = (next: StoredFacetState) => {
    setStored(next);
    writeFacetState(next);
  };
  const setAvailableFacetIds = useCallback((ids: readonly string[]) => {
    setAvailable(current =>
      current.length === ids.length && current.every((id, index) => id === ids[index]) ? current : [...ids]
    );
  }, []);
  const onAddFacet = (field: LogFacetField) => {
    if (!availableFacetIds.includes(field.id)) return false;
    save({
      ...active,
      hiddenFacetIds: active.hiddenFacetIds.filter(id => id !== field.id),
      addedFacetIds: addedFacetIds.includes(field.id) ? addedFacetIds : [...addedFacetIds, field.id],
      expandedFacetIds: expandedFacetIds.includes(field.id) ? expandedFacetIds : [...expandedFacetIds, field.id]
    });
    setVisible(true);
    setCoreOpen(true);
    return true;
  };
  return {
    visible,
    toggle: () => setVisible(current => !current),
    coreOpen,
    setCoreOpen,
    availableFacetIds,
    displayedFacetIds: [...CORE_FACET_IDS, ...addedFacetIds].filter(id => !active.hiddenFacetIds.includes(id)),
    fieldVisibility: personalVisibility(active, save),
    addedFacetIds,
    expandedFacetIds,
    setAvailableFacetIds,
    onAddFacet,
    removeFacet: (id: string) => {
      if (!availableFacetIds.includes(id) || CORE_FACET_IDS.includes(id)) return false;
      save({
        ...active,
        addedFacetIds: addedFacetIds.filter(item => item !== id),
        expandedFacetIds: expandedFacetIds.filter(item => item !== id)
      });
      return true;
    },
    toggleFacet: (id: string) =>
      save({
        ...active,
        expandedFacetIds: expandedFacetIds.includes(id)
          ? expandedFacetIds.filter(item => item !== id)
          : [...expandedFacetIds, id]
      })
  };
}

function personalVisibility(active: StoredFacetState, save: (value: StoredFacetState) => void) {
  return {
    hidden: active.hiddenFacetIds,
    hide: (id: string) => save({ ...active, hiddenFacetIds: [...new Set([...active.hiddenFacetIds, id])] }),
    show: (id: string) => save({ ...active, hiddenFacetIds: active.hiddenFacetIds.filter(item => item !== id) })
  };
}
