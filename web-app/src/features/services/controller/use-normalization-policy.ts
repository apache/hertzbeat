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

import { useMutation, useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { ApiMessageError } from '@/core/http/api-message';
import {
  loadNormalizationPolicy,
  previewNormalizationPolicy,
  saveNormalizationPolicy
} from '../api/otlp-normalization';
import type { NormalizationPolicy } from '../model/otlp-normalization';
import { servicesQueryKeys } from './services-query-keys';

export function useNormalizationPolicy(generation: number) {
  const id = useId();
  return useQuery({
    queryKey: servicesQueryKeys.normalization(id, generation),
    queryFn: ({ signal }) => loadNormalizationPolicy(signal),
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false
  });
}

export function useNormalizationDraft(initial: NormalizationPolicy) {
  const [baseline, accept] = useState(initial);
  const [draft, update] = useState(initial);
  const [saved, markSaved] = useState(false);
  const save = useMutation({
    mutationFn: saveNormalizationPolicy,
    onSuccess: published => {
      accept(published);
      update(published);
      markSaved(true);
    }
  });
  const dirty = JSON.stringify(draft) !== JSON.stringify(baseline);
  const conflicted = normalizationFailure(save.error) === 'conflict';

  function change(next: NormalizationPolicy) {
    update(next);
    markSaved(false);
    if (!conflicted) save.reset();
  }

  return { draft, dirty, saved, save, conflicted, change };
}

export function useNormalizationPreview(window: { from: number; to: number } | undefined) {
  return useMutation({
    mutationFn: (input: { search: string; environment: string; policy: NormalizationPolicy }) => {
      if (!window) throw new Error('Missing normalization preview window');
      return previewNormalizationPolicy(
        {
          start: window.from,
          end: window.to,
          search: input.search.trim() || undefined,
          environment: input.environment.trim() || undefined
        },
        input.policy
      );
    }
  });
}

export function normalizationFailure(error: unknown) {
  if (error instanceof ApiMessageError) {
    if (error.status === 409) return 'conflict';
    if (error.status === 400) return error.message === 'otlp_rename_rule_pattern' ? 'invalidPattern' : 'invalid';
    if (error.status === 401 || error.status === 403) return 'permission';
  }
  return 'unavailable';
}
