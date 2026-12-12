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
import { App } from 'antd';
import { useCallback, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useBeforeUnload, useBlocker } from 'react-router-dom';

/** Uses the same confirmation and route boundary as the monitor editor. */
export function useWorkflowUnsavedNavigation(
  isDirty: () => boolean,
  options?: {
    queryKey?: string;
    formQueryKey?: string | undefined;
    pending?: () => boolean;
    allowQueryChange?: (value: string | null) => boolean;
  }
) {
  const { modal } = App.useApp();
  const { t } = useTranslation();
  const queryKey = options?.queryKey;
  const formQueryKey = options?.formQueryKey;
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      (currentLocation.pathname !== nextLocation.pathname ||
        (formQueryKey !== undefined &&
          new URLSearchParams(currentLocation.search).get(formQueryKey) !==
            new URLSearchParams(nextLocation.search).get(formQueryKey)) ||
        (queryKey !== undefined &&
          new URLSearchParams(currentLocation.search).get(queryKey) !==
            new URLSearchParams(nextLocation.search).get(queryKey) &&
          !options?.allowQueryChange?.(new URLSearchParams(nextLocation.search).get(queryKey)))) &&
      isDirty()
  );
  const pending = options?.pending?.() ?? false;
  useBeforeUnload(
    useCallback(
      (event: BeforeUnloadEvent) => {
        if (!isDirty()) return;
        event.preventDefault();
        event.returnValue = '';
      },
      [isDirty]
    )
  );
  useEffect(() => {
    if (blocker.state !== 'blocked') return;
    if (!isDirty()) {
      blocker.reset();
      return;
    }
    if (pending) {
      const confirmation = modal.warning({
        title: t('inspection.checkpoint.pending'),
        onOk: blocker.reset,
        onCancel: blocker.reset
      });
      return () => confirmation.destroy();
    }
    const confirmation = modal.confirm({
      title: t('common.unsavedChangesConfirm'),
      okText: t('common.discardChanges'),
      cancelText: t('common.cancel'),
      onOk: blocker.proceed,
      onCancel: blocker.reset
    });
    return () => confirmation.destroy();
  }, [blocker, isDirty, modal, pending, t]);
}
