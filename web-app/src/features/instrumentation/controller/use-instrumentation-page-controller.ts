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

import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useRef } from 'react';
import { useBeforeUnload, useSearchParams } from 'react-router-dom';

import { readCatalogIntake } from '@/shared/navigation/catalog-intake';
import { useSession } from '@/core/auth/session-context';
import { monitorCapabilities } from '@/features/monitor';
import { applicationRoutePaths, buildMonitorCreatePath, monitorRoutePaths } from '@/shared/navigation/app-paths';

import { loadInstrumentationCatalog, loadIntakeProfiles } from '../api/instrumentation-api';
import type { InstrumentationDraft } from '../model/instrumentation-flow';
import { useReceiptMetric } from './use-receipt-metric';
import { instrumentationTokenCapability } from '../model/instrumentation-token-capability';
import { buildFlowReadiness } from './instrumentation-flow-readiness';
import { useDraftActions, useGuideActions } from './instrumentation-controller-actions';
import { useInstrumentationControllerState } from './instrumentation-controller-state';
import { useInstrumentationInitialization } from './use-instrumentation-initialization';
import { useInstrumentationProfile } from './use-instrumentation-profile';
import { useDestinationRefresh } from './use-destination-refresh';
import { useInstrumentationDetection } from './use-instrumentation-detection';
import { useReceiptCatalogActions } from './use-receipt-catalog-actions';

const keys = {
  catalog: ['instrumentation', 'catalog'] as const,
  profiles: ['instrumentation', 'intake-profiles'] as const
};

export function useInstrumentationPageController() {
  const session = useSession().session;
  const { tokenCapability, canCreateMonitor } = pageCapabilities(session);
  const { catalogQuery, profilesQuery } = useInstrumentationQueries();
  const initialization = useInstrumentationInitialization(catalogQuery, profilesQuery);
  const catalogOrigin = useCatalogOrigin();
  const state = useInstrumentationControllerState(catalogOrigin.service);
  const lifetime = useInstrumentationFlowLifetime();
  const { generationRef, startedAtRef, timerRef } = lifetime;

  useDefaultProfile(profilesQuery.data?.defaultProfileId, state.setDraft);

  const draftActions = useDraftActions(
    state,
    catalogQuery.data,
    profilesQuery.data?.defaultProfileId,
    startedAtRef,
    timerRef,
    generationRef
  );
  const profile = useInstrumentationProfile(
    state,
    generationRef,
    profilesQuery.data?.profiles,
    tokenCapability.canGenerateToken
  );
  const detection = useInstrumentationDetection(state, lifetime);
  const guideActions = useGuideActions(state, generationRef, profile.selected);
  const destinations = useDestinationRefresh(state, generationRef, profilesQuery.refetch, draftActions.patchDraft);
  const receiptActions = useReceiptCatalogActions(state.detection, state.draft.parameters);
  const metric = useReceiptMetric(state.detection);
  const readiness = buildFlowReadiness(state, catalogQuery.data, initialization.profilesState, profile.selected);
  useProtectUnacknowledgedToken(state.tokenAcknowledgementRequired);

  return {
    ...state,
    catalogReturnPath: catalogOrigin.returnPath,
    canCreateMonitor,
    agentlessTarget: canCreateMonitor
      ? buildMonitorCreatePath({ returnTo: applicationRoutePaths.instrumentation })
      : monitorRoutePaths.list,
    ...initialization,
    catalog: catalogQuery.data,
    profiles: profilesQuery.data,
    ...destinations,
    ...draftActions,
    ...guideActions,
    ...profile.tokenActions,
    setStage: (stage: Parameters<typeof state.setStage>[0]) => {
      if (!state.tokenAcknowledgementRequiredRef.current) state.setStage(stage);
    },
    acknowledgeGeneratedToken: () => state.setTokenAcknowledgementRequired(false),
    canGenerateToken: profile.canGenerateToken,
    requiresToken: profile.requiresToken,
    ...detection,
    receiptActions,
    metric,
    ...readiness
  };
}

function pageCapabilities(session: ReturnType<typeof useSession>['session']) {
  return {
    tokenCapability: instrumentationTokenCapability(session?.roles ?? []),
    canCreateMonitor: monitorCapabilities(session?.roles ?? []).canWrite
  };
}

function useCatalogOrigin() {
  const [params] = useSearchParams();
  return readCatalogIntake(params);
}

function useProtectUnacknowledgedToken(required: boolean) {
  useBeforeUnload(
    useCallback(
      event => {
        if (!required) return;
        event.preventDefault();
        event.returnValue = '';
      },
      [required]
    )
  );
}

function useInstrumentationFlowLifetime() {
  const startedAtRef = useRef<number | undefined>(undefined);
  const timerRef = useRef<number | undefined>(undefined);
  const generationRef = useRef(0);
  useControllerLifetime(generationRef, timerRef);
  return { generationRef, startedAtRef, timerRef };
}

function useControllerLifetime(
  generationRef: React.MutableRefObject<number>,
  timerRef: React.MutableRefObject<number | undefined>
) {
  useEffect(
    () => () => {
      // Token state is destroyed with this controller and is never persisted.
      generationRef.current += 1;
      if (timerRef.current) window.clearTimeout(timerRef.current);
    },
    [generationRef, timerRef]
  );
}

function useInstrumentationQueries() {
  const catalogQuery = useQuery({
    queryKey: keys.catalog,
    queryFn: ({ signal }) => loadInstrumentationCatalog(signal)
  });
  const profilesQuery = useQuery({
    queryKey: keys.profiles,
    refetchOnWindowFocus: false,
    queryFn: ({ signal }) => loadIntakeProfiles(signal)
  });
  return { catalogQuery, profilesQuery };
}

function useDefaultProfile(
  defaultId: string | undefined,
  setDraft: (value: React.SetStateAction<InstrumentationDraft>) => void
) {
  useEffect(() => {
    if (!defaultId) return;
    setDraft(current => (current.intakeProfileId ? current : { ...current, intakeProfileId: defaultId }));
  }, [defaultId, setDraft]);
}
