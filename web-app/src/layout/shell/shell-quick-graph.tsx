/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Modal, Spin } from 'antd';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import { applicationRoutePaths } from '@/shared/navigation/app-paths';
import { readQuickGraphTitle } from '@/shared/navigation/quick-graph';
import { useSharedTimeOptional } from '@/shared/time';

import styles from './hertzbeat-shell.module.css';
import { QuickGraphContext } from './quick-graph-context';

async function loadQuickGraphEditor() {
  const { QuickGraphEditor } = await import('@/features/explore');
  return { default: QuickGraphEditor };
}

const QuickGraphEditor = lazy(loadQuickGraphEditor);

export function ShellQuickGraph({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const time = useSharedTimeOptional();
  const [openedLocally, setOpenedLocally] = useState(false);
  const trigger = useRef<HTMLElement | null>(null);
  const search = location.pathname === applicationRoutePaths.explore ? location.search : undefined;
  const title = search === undefined ? undefined : readQuickGraphTitle(location.hash);
  const isOpen = openedLocally || title !== undefined;
  const openGraph = useCallback(() => {
    if (isOpen) return;
    trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setOpenedLocally(true);
  }, [isOpen]);
  useQuickGraphShortcut(isOpen ? null : openGraph);
  const historyState: unknown = location.state;
  const close = () => {
    setOpenedLocally(false);
    const returnFocus = trigger.current;
    trigger.current = null;
    if (title !== undefined)
      void navigate(
        { pathname: location.pathname, search: location.search, hash: '' },
        { replace: true, state: historyState, preventScrollReset: true }
      );
    requestAnimationFrame(() => {
      if (!trigger.current && returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
    });
  };
  return (
    <QuickGraphContext.Provider value={openGraph}>
      {children}
      {isOpen && (
        <Modal
          open
          title={t('quickGraph.name')}
          onCancel={close}
          footer={null}
          focusTriggerAfterClose={false}
          width="min(1160px, calc(100vw - 24px))"
          className={styles.quickGraphModal ?? ''}
        >
          <Suspense fallback={<Spin />}>
            <QuickGraphEditor
              key={title === undefined ? 'local' : location.search + location.hash}
              search={search}
              initialTitle={title ?? ''}
              timeWindow={time?.window}
              onClose={close}
            />
          </Suspense>
        </Modal>
      )}
    </QuickGraphContext.Provider>
  );
}

const editable =
  'input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"],[role="combobox"],[role="menu"],[role="listbox"]';

function useQuickGraphShortcut(openGraph: (() => void) | null) {
  useEffect(() => {
    if (!openGraph) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'g' || event.defaultPrevented || event.repeat || event.isComposing) return;
      if (event.altKey || event.shiftKey || event.metaKey || event.ctrlKey) return;
      if (event.target instanceof Element && event.target.closest(editable)) return;
      const dialogs = document.querySelectorAll('[role="dialog"],[aria-modal="true"]');
      if ([...dialogs].some(el => el.getClientRects().length > 0)) return;
      event.preventDefault();
      openGraph();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openGraph]);
}
