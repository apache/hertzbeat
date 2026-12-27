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

import { useState } from 'react';

import {
  reviewRegistration,
  type RegistrationEntry,
  type RegistrationResult,
  type RegistrationScope
} from '../model/entity-registration-model';
import { entityRegistrationQueryKeys } from '../model/entity-registration-query';

export type RegistrationSession = {
  scope: RegistrationScope;
  timeZone: string;
  workspaceId: string;
};

export type SessionOutcomes = {
  session: RegistrationSession;
  values: ReadonlyMap<string, RegistrationResult>;
};

type SessionReview = {
  session: RegistrationSession;
  excluded: Set<string>;
  confirmed?: RegistrationEntry[] | undefined;
};

export function registrationKeys(workspaceId: string, scope: RegistrationScope) {
  return {
    preview: entityRegistrationQueryKeys.preview(workspaceId, scope),
    apply: entityRegistrationQueryKeys.apply(workspaceId, scope)
  };
}

export function registrationContext(
  scope: RegistrationScope | undefined,
  workspaceId: string,
  session: RegistrationSession | undefined,
  canWrite: boolean
) {
  const sessionOpen = session?.workspaceId === workspaceId ? session : undefined;
  const activeScope = sessionOpen?.scope ?? scope;
  const keys = activeScope ? registrationKeys(workspaceId, activeScope) : undefined;
  return {
    session: sessionOpen,
    scope: activeScope,
    keys,
    open: Boolean(sessionOpen && keys && canWrite && scope)
  };
}

export function useRegistrationReview(
  session: RegistrationSession | undefined,
  rows: RegistrationEntry[],
  outcomes: ReadonlyMap<string, RegistrationResult>
) {
  const [stored, setStored] = useState<SessionReview>();
  const current = session && stored?.session === session ? stored : undefined;
  const { excluded = emptyExcluded, confirmed } = current ?? {};
  const review = reviewRegistration(rows, excluded, confirmed, outcomes);
  const setExcluded = (next: Set<string>) => {
    if (!session) return;
    setStored(previous => {
      const active = previous?.session === session ? previous : { session, excluded };
      return active.confirmed ? active : { ...active, excluded: next };
    });
  };
  const setConfirmed = (next: RegistrationEntry[]) => {
    if (session) setStored({ session, excluded, confirmed: next });
  };
  return { review, confirmed, excluded, setConfirmed, setExcluded };
}

const emptyExcluded: Set<string> = new Set();
