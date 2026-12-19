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

import { useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { App } from 'antd';
import { useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  loadPublicAccessConfig,
  publicAccessConfigQueryKey,
  savePublicAccessConfig
} from '../api/public-access-config-api';
import { PublicAccessConfigContractError } from '../api/public-access-config-schema';
import {
  buildPublicAccessConfigPayload,
  createPublicAccessConfigDraft,
  publicAccessConfigDraftValid,
  samePublicAccessConfig,
  type PublicAccessConfig,
  type PublicAccessConfigDraft
} from '../model/public-access-config-model';

export function usePublicAccessConfigController(canConfigure: boolean, onIntakeSaved?: () => void) {
  const { message } = App.useApp();
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const intakeOnly = Boolean(onIntakeSaved);
  const query = usePublishedAddresses(intakeOnly);
  const [draft, setDraft] = useState<{ baseline: PublicAccessConfig; fields: PublicAccessConfigDraft } | null>(null);
  const command = usePublicAccessSaveOwnership(canConfigure);
  const current = query.data ? (draft?.fields ?? createPublicAccessConfigDraft(query.data)) : null;
  const { payload, valid, dirty } = describeDraft(current, query.data, intakeOnly);

  const update = (field: keyof PublicAccessConfigDraft, value: string) => {
    const baseline = query.data;
    if (!command.canEdit() || !baseline || (intakeOnly && field === 'publicBaseUrl')) return;
    setDraft(previous => ({
      baseline: previous?.baseline ?? baseline,
      fields: { ...(previous?.fields ?? createPublicAccessConfigDraft(baseline)), [field]: value }
    }));
  };

  const save = async () => {
    if (!command.canEdit() || !payload || !valid || !draft) return;
    const owner = command.begin();
    try {
      const receipt = await publishAddresses(payload, intakeOnly ? draft.baseline : undefined, () =>
        command.isCurrent(owner)
      );
      if (!command.isCurrent(owner)) return;
      if (!receipt) {
        void message.error(t('systemConfig.publicAccess.saveFailed'));
        return;
      }
      queryClient.setQueryData(publicAccessConfigQueryKey, receipt.addresses);
      setDraft(null);
      if (receipt.conflict) {
        void message.error(t('systemConfig.publicAccess.intakeChanged'));
        return;
      }
      void message.success(t('systemConfig.publicAccess.saveSuccess'));
      onIntakeSaved?.();
    } finally {
      command.finish(owner);
    }
  };

  return {
    state:
      onIntakeSaved && query.isFetching
        ? { kind: 'loading' as const }
        : publicAccessViewState(query, current, dirty, command.saving, valid),
    actions: {
      discard: () => command.canEdit() && setDraft(null),
      retry: () => void query.refetch(),
      save: () => void save(),
      update
    }
  };
}

function usePublishedAddresses(intakeOnly: boolean) {
  return useQuery({
    queryKey: publicAccessConfigQueryKey,
    refetchOnMount: intakeOnly ? 'always' : true,
    refetchOnWindowFocus: !intakeOnly,
    queryFn: ({ signal }) => loadPublicAccessConfig(signal),
    retry: false
  });
}

function describeDraft(
  current: PublicAccessConfigDraft | null,
  data: PublicAccessConfig | undefined,
  intakeOnly: boolean
) {
  const payload = current ? buildPublicAccessConfigPayload(current) : null;
  const valid = Boolean(
    current &&
    publicAccessConfigDraftValid(current) &&
    (!intakeOnly || payload?.serverOtlpHttpEndpoint || payload?.serverOtlpGrpcEndpoint)
  );
  const dirty = Boolean(payload && data && !samePublicAccessConfig(payload, data));
  return { payload, valid, dirty };
}

function publicAccessViewState(
  query: Pick<
    UseQueryResult<Awaited<ReturnType<typeof loadPublicAccessConfig>>>,
    'isPending' | 'isError' | 'error' | 'data'
  >,
  current: PublicAccessConfigDraft | null,
  dirty: boolean,
  saving: boolean,
  valid: boolean
) {
  if (query.isPending) return { kind: 'loading' } as const;
  if (query.isError) {
    return {
      kind: query.error instanceof PublicAccessConfigContractError ? ('invalid' as const) : ('unavailable' as const)
    };
  }
  if (query.data && current) {
    return { kind: 'ready' as const, current, dirty, saving, valid };
  }
  return { kind: 'unavailable' } as const;
}

function usePublicAccessSaveOwnership(canConfigure: boolean) {
  const [saving, setSaving] = useState(false);
  const [previousCanConfigure, setPreviousCanConfigure] = useState(canConfigure);
  if (previousCanConfigure !== canConfigure) {
    setPreviousCanConfigure(canConfigure);
    if (!canConfigure) setSaving(false);
  }
  const mountedRef = useRef(true);
  const canConfigureRef = useRef(canConfigure);
  const ownerRef = useRef<symbol | null>(null);
  useLayoutEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      ownerRef.current = null;
    };
  }, []);
  useLayoutEffect(() => {
    canConfigureRef.current = canConfigure;
    if (!canConfigure) ownerRef.current = null;
  }, [canConfigure]);
  const canEdit = () => mountedRef.current && canConfigureRef.current && ownerRef.current === null;
  const isCurrent = (owner: symbol) => mountedRef.current && canConfigureRef.current && ownerRef.current === owner;
  return {
    canEdit,
    isCurrent,
    saving,
    begin: () => {
      const owner = Symbol('public-access-save');
      ownerRef.current = owner;
      setSaving(true);
      return owner;
    },
    finish: (owner: symbol) => {
      if (!isCurrent(owner)) return;
      ownerRef.current = null;
      setSaving(false);
    }
  };
}

async function publishAddresses(
  payload: PublicAccessConfig,
  baseline: PublicAccessConfig | undefined,
  isCurrent: () => boolean
) {
  // The setup dialog edits a subset of the shared settings. Check the entire snapshot before replacing it.
  if (baseline) {
    const latest = await loadPublicAccessConfig().catch(() => null);
    if (!isCurrent() || !latest) return null;
    if (!samePublicAccessConfig(latest, baseline)) return { conflict: true, addresses: latest };
  }
  const addresses = await savePublicAccessConfig(payload).catch(() => (isCurrent() ? proveWrite(payload) : null));
  return addresses ? { conflict: Boolean(baseline && !samePublicAccessConfig(addresses, payload)), addresses } : null;
}

async function proveWrite(intended: ReturnType<typeof buildPublicAccessConfigPayload>) {
  try {
    const current = await loadPublicAccessConfig();
    return samePublicAccessConfig(current, intended) ? current : null;
  } catch {
    return null;
  }
}
