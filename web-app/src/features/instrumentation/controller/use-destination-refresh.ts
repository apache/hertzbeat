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
import type { UseQueryResult } from '@tanstack/react-query';
import { useRef, useState, type MutableRefObject } from 'react';

import type { IntakeProfilesResponse } from '../model/instrumentation-v2-contract';
import type { InstrumentationControllerState } from './instrumentation-controller-state';

function refreshedProfile(data: IntakeProfilesResponse | undefined, currentId: string, preferServer: boolean) {
  const available = data?.profiles.filter(profile => profile.availability === 'available') ?? [];
  const preferred = available.find(profile => (preferServer ? profile.kind === 'server' : profile.id === currentId));
  if (preferred || preferServer) return preferred;
  return available.find(profile => profile.id === data?.defaultProfileId);
}

export function useDestinationRefresh(
  state: InstrumentationControllerState,
  generation: MutableRefObject<number>,
  refetch: UseQueryResult<IntakeProfilesResponse>['refetch'],
  select: (patch: { intakeProfileId: string }) => void
) {
  const [refreshing, setRefreshing] = useState(false);
  const [failed, setFailed] = useState(false);
  const lock = useRef(false);
  const refreshDestinations = async (preferServer = false) => {
    if (lock.current || state.tokenAcknowledgementRequiredRef.current) return;
    const owner = generation.current;
    lock.current = true;
    setRefreshing(true);
    try {
      const result = await refetch();
      if (generation.current !== owner) return;
      const data = result.isError ? undefined : result.data;
      const profile = refreshedProfile(data, state.draft.intakeProfileId, preferServer);
      setFailed(!data || (preferServer && !profile));
      select({ intakeProfileId: profile?.id ?? '' });
    } finally {
      lock.current = false;
      setRefreshing(false);
    }
  };
  return { refreshDestinations, refreshingDestinations: refreshing, refreshFailed: failed };
}
