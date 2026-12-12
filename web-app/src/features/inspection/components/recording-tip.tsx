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
import { useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { practiceDraftLocale } from '../model/inspection-practice';
import { recordingTipStage } from '../model/recording-tip';
import type { RecordingWorkspaceView } from '../model/recording-workspace';
import styles from './recording-tip.module.css';
import { PracticeTour } from './practice-tour';

import { TipContext, type Stage } from './recording-tip-context';
type Step =
  | 'target'
  | 'start'
  | 'choose'
  | 'account'
  | 'create'
  | 'authorize'
  | 'configure'
  | 'link'
  | 'fill'
  | 'submit'
  | 'business'
  | 'stop'
  | 'destination'
  | 'assertion'
  | 'expectation'
  | 'save'
  | 'replay'
  | 'consent'
  | 'prepare'
  | 'editor'
  | 'review'
  | 'import'
  | 'trial';
export function RecordingWorkspaceTips({
  state,
  offersAccounts,
  children
}: {
  state: RecordingWorkspaceView;
  offersAccounts: boolean;
  children: ReactNode;
}) {
  const [anchor, setAnchor] = useState<HTMLDivElement | null>(null);
  const [approvalNotice, setApprovalNotice] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const practice = Boolean(practiceDraftLocale(state.draft));
  const stage = practice ? undefined : recordingTipStage(state, offersAccounts, approvalNotice);
  return (
    <TipContext.Provider
      value={{
        practice,
        approvalNotice,
        stage: dialogOpen ? undefined : stage,
        dialogStage: stage,
        setDialogOpen,
        anchor,
        setAnchor,
        setApprovalNotice
      }}
    >
      {children}
    </TipContext.Provider>
  );
}

// Only the open dialog can describe its next action while it owns focus.
export function RecordingTipDialog({ open, children }: { open: boolean; children: ReactNode }) {
  const parent = useContext(TipContext);
  const setOpen = parent?.setDialogOpen;
  useLayoutEffect(() => {
    if (!open || !setOpen) return;
    setOpen(true);
    return () => setOpen(false);
  }, [open, setOpen]);
  const stage = parent?.dialogStage === 'prepare' ? 'review' : parent?.dialogStage;
  return (
    <TipContext.Provider value={parent && { ...parent, stage: open ? stage : undefined }}>
      {children}
    </TipContext.Provider>
  );
}

// The approval panel owns its polling. Defer to its visible notice or decision buttons.
export function RecordingTipApprovalRegion({ children }: { children: ReactNode }) {
  const region = useRef<HTMLDivElement>(null);
  const notify = useContext(TipContext)?.setApprovalNotice;
  useLayoutEffect(() => {
    const node = region.current;
    if (!node || !notify) return;
    const read = () => notify(Boolean(node.querySelector('button, [role="alert"], [role="status"]')));
    const observer = new MutationObserver(read);
    observer.observe(node, { childList: true, subtree: true });
    read();
    return () => {
      observer.disconnect();
      notify(false);
    };
  }, [notify]);
  return <div ref={region}>{children}</div>;
}

export function RecordingTipAnchor({ children }: { children?: ReactNode }) {
  const context = useContext(TipContext);
  return (
    <div className={styles.anchor} ref={context?.setAnchor}>
      {children}
    </div>
  );
}

export function RecordingTip({ step, when, atAnchor = false }: { step: Step; when?: Stage; atAnchor?: boolean }) {
  const context = useContext(TipContext);
  if (context?.practice || (when && context?.stage !== when)) return null;
  const tip = <TipBody step={step} />;
  return atAnchor ? context?.anchor && createPortal(tip, context.anchor) : tip;
}

export function RecordingTipAction({
  step,
  show,
  practice = false,
  children
}: {
  step: 'review' | 'trial';
  show: boolean;
  practice?: boolean;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div className={styles.action}>
      {children}
      {show &&
        (practice ? (
          <PracticeTour
            phase={3}
            step={step}
            placement="bottom"
            description={t(step === 'review' ? 'inspection.practice.reviewHelp' : 'inspection.practice.trial')}
          />
        ) : (
          <RecordingTip step={step} />
        ))}
    </div>
  );
}

const preference = 'inspection.recorder.tips.hidden';
let sessionHidden = false;
function hiddenPreference() {
  try {
    return window.localStorage.getItem(preference) === '1';
  } catch {
    return sessionHidden;
  }
}

function TipBody({ step }: { step: Step }) {
  const { t } = useTranslation();
  const [hidden, setHidden] = useState(hiddenPreference);
  const toggle = () => {
    sessionHidden = !hidden;
    setHidden(!hidden);
    try {
      if (hidden) window.localStorage.removeItem(preference);
      else window.localStorage.setItem(preference, '1');
    } catch {
      // Storage may be disabled. Keep the preference for this visit.
    }
  };
  return (
    <div className={hidden ? styles.reopen : styles.tip} data-recording-tip={hidden ? undefined : step}>
      {!hidden && (
        <span aria-live="polite" aria-atomic="true">
          <strong>{t('inspection.recorder.tips.next')}</strong> {t('inspection.recorder.tips.' + step)}
        </span>
      )}
      <button type="button" onClick={toggle}>
        {t('inspection.recorder.tips.' + (hidden ? 'reopen' : 'skip'))}
      </button>
    </div>
  );
}
