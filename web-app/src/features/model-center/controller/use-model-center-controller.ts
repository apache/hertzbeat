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

import { useRef, useState } from 'react';
import { useAgentProviderController } from '@/features/ai-workspace';
import {
  loadModelProfiles,
  loadModelVerifications,
  loadVisualFamilies,
  publishModelProfile,
  testModelProfile
} from '../api/model-api';
import type { ModelProfile, ModelVerification, ProfileWrite } from '../model/model-contract';
import { useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { mergeVerifiedReceipts } from '../model/model-center-view';
import { modelQueryKeys } from '../model/model-query-keys';
const reloadErrors = new Set([
  'MODEL_PROFILE_VERSION_CONFLICT',
  'MODEL_PROFILE_RELOAD_FAILED',
  'MODEL_PROFILE_NOT_FOUND'
]);

export function useModelCenterController() {
  const providers = useAgentProviderController(true);
  const profiles = useQuery({ queryKey: modelQueryKeys.profiles(), queryFn: loadModelProfiles });
  const families = useQuery({ queryKey: modelQueryKeys.families(), queryFn: loadVisualFamilies });
  const editor = useProfileEditor(profiles);
  const verification = useModelVerification();
  return { providers, profiles, families, ...verification, ...editor };
}

function useModelVerification() {
  const queryClient = useQueryClient();
  const history = useQuery({ queryKey: modelQueryKeys.verifications(), queryFn: loadModelVerifications });
  const [confirmed, setConfirmed] = useState<ModelVerification[]>([]);
  const active = useRef(false);
  const [testing, setTesting] = useState<string>();
  const [testError, setTestError] = useState<string>();
  const test = async (revision: string) => {
    if (active.current) return;
    active.current = true;
    setTesting(revision);
    setTestError(undefined);
    try {
      const receipt = await testModelProfile(revision);
      setConfirmed(current => [receipt, ...current.filter(item => item.revisionId !== revision)]);
      void queryClient.invalidateQueries({ queryKey: modelQueryKeys.verifications() });
    } catch (failure) {
      setTestError(
        failure instanceof Error && /^[A-Z_]+$/.test(failure.message) ? failure.message : 'MODEL_TEST_UNAVAILABLE'
      );
    } finally {
      active.current = false;
      setTesting(undefined);
    }
  };
  const verifications = {
    data: mergeVerifiedReceipts(history.data, confirmed),
    isPending: history.isPending,
    isError: history.isError,
    refetch: history.refetch
  };
  return { verifications, testing, test, testError };
}

function useProfileEditor(profiles: Pick<UseQueryResult<ModelProfile[]>, 'refetch'>) {
  const [errorCode, setErrorCode] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [editor, setEditor] = useState<ModelProfile | null | undefined>();
  const pending = useRef(false);
  const needsLatest = errorCode !== undefined && reloadErrors.has(errorCode);
  const publish = async (write: ProfileWrite) => {
    if (pending.current || needsLatest) return;
    pending.current = true;
    setBusy(true);
    setErrorCode(undefined);
    try {
      await publishModelProfile(
        {
          ...write,
          modelFamily: write.capability === 'VISION' ? write.modelFamily : null,
          expectedVersion: editor?.version
        },
        editor?.profileId
      );
      setEditor(undefined);
      await profiles.refetch();
    } catch (failure) {
      setErrorCode(failure instanceof Error && /^[A-Z_]+$/.test(failure.message) ? failure.message : 'REQUEST_FAILED');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  const edit = (value: ModelProfile | null | undefined) => {
    setErrorCode(undefined);
    setEditor(value);
  };

  const reloadEditor = async () => {
    if (!editor || pending.current) return;
    pending.current = true;
    setBusy(true);
    try {
      const { data } = await profiles.refetch({ throwOnError: true });
      const latest = data?.find(profile => profile.profileId === editor.profileId);
      if (latest) edit(latest);
      else setErrorCode('MODEL_PROFILE_NOT_FOUND');
    } catch {
      setErrorCode('MODEL_PROFILE_RELOAD_FAILED');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  return {
    errorCode,
    failed: errorCode !== undefined,
    needsLatest,
    reloadEditor,
    busy,
    editor,
    edit,
    publish
  };
}
