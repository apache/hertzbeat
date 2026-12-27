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

import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useOwnsLocation } from '@/shared/navigation/active-location-key';
import { useSession } from '@/core/auth/session-context';
import { buildExplorePath, type ExploreQuery } from '../model/explore-model';
import { readSavedQuery, isSavedViewReference, type SavedQueryRecord } from '../model/explore-saved-query-model';
import type { SavedQueryGroup } from '../model/explore-saved-query-view-model';
import { useSavedQueryCatalog } from './use-saved-query-catalog';
import { useSavedViewDirectoryPreferences } from './use-saved-view-directory-preferences';

export function useSavedQueryActiveContext(query: ExploreQuery) {
  const open = useLocation().hash === '#saved-queries';
  const { session } = useSession();
  const canWrite = hasSavedViewWriteRole(session?.roles);
  const [quickOpen, setQuickOpen] = useState(false);
  const catalog = useSavedQueryCatalog(open || Boolean(query.savedView), quickOpen ? query.signal : undefined);
  const directoryRecords = catalog.groups.flatMap(item => item.records);
  const catalogReady = catalog.groups.every(item => item.state === 'ready');
  const group = catalog.groups.find(item => item.signal === query.signal)!;
  const active = findActiveRecord(group.state, group.records, query.savedView);
  const directory = useSavedViewDirectoryPreferences(
    session ?? {},
    directoryRecords,
    catalogReady,
    readyRecordKey(active)
  );
  const reference = useSavedViewReference(active, group.state);
  return { open, setQuickOpen, session, canWrite, catalog, group, active, directory, ...reference };
}

export function hasSavedViewWriteRole(roles: string[] | undefined) {
  return roles?.some(role => role === 'ADMIN' || role === 'USER') ?? false;
}

function findActiveRecord(state: string, records: SavedQueryRecord[], viewKey: string | undefined) {
  return state === 'ready' ? records.find(item => item.viewKey === viewKey) : undefined;
}

function readyRecordKey(record: SavedQueryRecord | undefined) {
  return record && readSavedQuery(record).kind === 'ready' ? record.viewKey : undefined;
}

function useSavedViewReference(active: SavedQueryRecord | undefined, state: SavedQueryGroup['state']) {
  const { pathname, search, hash } = useLocation();
  const navigate = useNavigate();
  const ownsLocation = useOwnsLocation();
  const reference = isSavedViewReference(search);
  const current = pathname + search;
  const target = reference && active ? resolvedViewPath(active, pathname, search) : undefined;
  useEffect(() => {
    if (!target || target === current || !ownsLocation()) return;
    void navigate(target + hash, { replace: true, state: { replaceExploreQuery: true } });
  }, [target, current, hash, navigate, ownsLocation]);
  // A time-only record can resolve to the same URL. Wait for the record, not a change of URL.
  const referenceBlocked = reference && !target && state !== 'loading';
  return {
    holdHistory: reference && target !== current,
    referenceError: referenceBlocked ? referenceErrorMessage(active, state) : undefined
  };
}

function referenceErrorMessage(active: SavedQueryRecord | undefined, state: SavedQueryGroup['state']) {
  if (state !== 'ready') return `exploreSaved.states.${state}` as const;
  const result = active && readSavedQuery(active);
  return result?.kind === 'unavailable'
    ? (`exploreSaved.reasons.${result.reason}` as const)
    : 'exploreSaved.activeUnavailable';
}

function resolvedViewPath(active: SavedQueryRecord, pathname: string, search: string) {
  const result = readSavedQuery(active);
  if (result.kind === 'ready') return buildExplorePath({ ...result.query, savedView: active.viewKey });
  if (result.reason !== 'retiredReferenceJoin') return undefined;
  const params = new URLSearchParams(search);
  params.set('logReferenceJoin', 'retired');
  return pathname + '?' + params.toString();
}
