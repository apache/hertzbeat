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

import type { Key } from 'react';
import type { ServiceSelection } from '@/shared/navigation/services-path';

export type RegistrationScope = {
  start: number;
  end: number;
  environment?: string | undefined;
  serviceNamespace?: string | undefined;
  serviceName?: string | undefined;
  search?: string | undefined;
  serviceSelection?: ServiceSelection | undefined;
};

export type RegistrationService = {
  serviceName: string;
  serviceNamespace?: string | null | undefined;
  environment?: string | null | undefined;
};

export type RegistrationEntry = {
  service: RegistrationService;
  status: 'new' | 'registered' | 'conflict' | 'ignored';
  entityId?: number | null | undefined;
  monitors: Array<{ id: number; name: string }>;
  monitorConflicts: number;
};

export type RegistrationResult = {
  service: RegistrationService;
  status: 'created' | 'registered' | 'missing' | 'conflict' | 'unavailable';
  entityId?: number | null | undefined;
};

export type RegistrationStatus = RegistrationEntry['status'] | RegistrationResult['status'];
export type DisplayedRegistrationStatus = RegistrationStatus | 'detached';

export type RegistrationReview = {
  eligible: RegistrationEntry[];
  liveSelection: RegistrationEntry[];
  reviewed: RegistrationEntry[];
  completed: RegistrationEntry[];
  actionable: RegistrationEntry[];
  conflicts: RegistrationEntry[];
  ignored: RegistrationEntry[];
  selectionLocked: boolean;
  selectedKeys: string[];
};

export type RegistrationDialogView = {
  scope: RegistrationScope;
  timeZone: string;
  rows: RegistrationEntry[];
  review: RegistrationReview;
  outcomes: ReadonlyMap<string, RegistrationResult>;
  excluded: Set<string>;
  previewPending: boolean;
  previewFetching: boolean;
  previewError: boolean;
  applyPending: boolean;
  applyError: boolean;
  setExcluded: (next: Set<string>) => void;
  submit: () => void;
  close: () => void;
};

export type EntityRegistrationView = {
  open: () => void;
  dialog?: RegistrationDialogView | undefined;
};

export function registrationRowKey(value: RegistrationService) {
  return JSON.stringify([value.serviceName, value.serviceNamespace ?? null, value.environment ?? null]);
}

// The catalog has one logical service per name and namespace in a workspace.
// Deployments still need separate selections and outcomes.
export function countNewServices(rows: RegistrationEntry[]) {
  return new Set(
    rows
      .filter(row => row.status === 'new')
      .map(({ service }) => JSON.stringify([service.serviceName, service.serviceNamespace ?? null]))
  ).size;
}

export function reviewRegistration(
  rows: RegistrationEntry[],
  excluded: ReadonlySet<string>,
  confirmed: RegistrationEntry[] | undefined,
  outcomes: ReadonlyMap<string, RegistrationResult>
): RegistrationReview {
  const eligible = rows.filter(isAutomaticRegistrationEntry);
  const liveSelection = eligible.filter(row => !excluded.has(registrationRowKey(row.service)));
  const reviewed = confirmed ?? liveSelection;
  const completed = reviewed.filter(row => isRegistrationComplete(outcomeFor(outcomes, row)?.status));
  return {
    eligible,
    liveSelection,
    reviewed,
    completed,
    actionable: reviewed.filter(row => !isRegistrationComplete(outcomeFor(outcomes, row)?.status)),
    conflicts: rows.filter(hasRegistrationConflict),
    ignored: rows.filter(row => row.status === 'ignored'),
    selectionLocked: confirmed !== undefined,
    selectedKeys: reviewed.map(row => registrationRowKey(row.service))
  };
}

export function excludedRegistrationKeys(eligible: RegistrationEntry[], selectedKeys: Key[]) {
  const selected = new Set(selectedKeys.map(String));
  return new Set(eligible.map(row => registrationRowKey(row.service)).filter(key => !selected.has(key)));
}

export function isRegistrationComplete(status: RegistrationStatus | undefined) {
  return status === 'created' || status === 'registered';
}

function isAutomaticRegistrationEntry(row: RegistrationEntry) {
  return row.status === 'new' || (row.status === 'registered' && row.monitors.length > 0);
}

function hasRegistrationConflict(row: RegistrationEntry) {
  return row.status === 'conflict' || row.monitorConflicts > 0;
}

export const registrationStatusPresentation = {
  new: { color: 'warning', label: 'entity.catalog.pendingRegistration' },
  registered: { color: 'success', label: 'entityRegistration.states.registered' },
  conflict: { color: 'error', label: 'entityRegistration.states.conflict' },
  ignored: { color: 'default', label: 'entityRegistration.states.ignored' },
  detached: { color: 'warning', label: 'entityRegistration.detached' },
  created: { color: 'success', label: 'entityRegistration.states.created' },
  missing: { color: 'error', label: 'entityRegistration.states.missing' },
  unavailable: { color: 'error', label: 'entityRegistration.states.unavailable' }
} as const satisfies Record<DisplayedRegistrationStatus, { color: string; label: string }>;

export function outcomeFor(
  outcomes: ReadonlyMap<string, RegistrationResult>,
  row: RegistrationEntry
): RegistrationResult | undefined {
  return outcomes.get(registrationRowKey(row.service));
}
