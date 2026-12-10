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
import { loadModelProfiles, loadVisualFamilies, publishModelProfile } from '../api/model-api';
import type { ModelProfile, ProfileWrite } from '../model/model-contract';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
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
  return { providers, profiles, families, ...editor };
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
