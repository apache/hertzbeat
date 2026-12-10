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
import { LoadingOutlined } from '@ant-design/icons';
import { Alert, Button, Input, Modal, type InputRef } from 'antd';
import { useId, useRef, type Ref } from 'react';
import { DirectRecordingRules } from '@/features/browser-domain-policy';
import { RecordingCapabilityNotice } from './recording-capability-notice';
import { useTranslation } from 'react-i18next';
import {
  directRecordingExecutorReady,
  directRecordingTargetUrl,
  type DirectRecordingView
} from '../model/direct-recording';
import styles from './direct-recording-dialog.module.css';
import { DirectRecordingCollector, DirectRecordingExecutorStatus } from './direct-recording-executor-status';
import { RecordingTip } from './recording-tip';
import { PracticeTour } from './practice-tour';

type DirectRecordingDialogProps = {
  state: DirectRecordingView;
  onReopen: (path: string) => void;
};

export function DirectRecordingDialog({ state, onReopen }: DirectRecordingDialogProps) {
  const { t } = useTranslation();
  const targetRef = useRef<InputRef>(null);
  const ready = directRecordingExecutorReady(state.executors, state.collector);
  const startDisabled = state.pending || state.invalid || !state.target.trim() || !ready;
  const tip = directRecordingTip(state, ready);
  const startLabel = state.practice ? 'inspection.practice.start' : 'inspection.recorder.direct.start';
  const start = () => {
    if (!startDisabled) void state.start();
  };
  return (
    <>
      {state.error && !state.open && <Alert type="warning" message={t(state.error)} />}
      <Modal
        open={state.open}
        title={t(state.practice ? 'inspection.practice.title' : 'inspection.recorder.direct.title')}
        onCancel={state.close}
        onOk={start}
        footer={buttons => (
          <>
            {tip === 'start' && <StartTip practice={Boolean(state.practice)} />}
            {buttons}
          </>
        )}
        afterOpenChange={open => {
          const input = targetRef.current?.input;
          if (!open || !input || input.disabled) return;
          if (!input.closest('.ant-modal-content')?.contains(input.ownerDocument.activeElement))
            input.focus({ preventScroll: true });
        }}
        okText={t(state.retained && !state.pending ? 'inspection.recorder.direct.retry' : startLabel)}
        cancelText={t('common.cancel')}
        closable={!state.pending}
        keyboard={!state.pending}
        maskClosable={!state.pending}
        okButtonProps={{
          disabled: startDisabled,
          ...(state.practice && { 'data-inspection-practice-launch': 'true', 'data-practice-action': 'start' })
        }}
        cancelButtonProps={{ disabled: state.pending }}
      >
        <div role="status" aria-live="polite" aria-atomic="true" className={styles.preparing}>
          {state.pending && (
            <>
              <LoadingOutlined aria-hidden="true" />
              {t('inspection.recorder.preparingTab')}
            </>
          )}
        </div>
        <DirectRecordingFields
          state={state}
          onReopen={onReopen}
          start={start}
          targetRef={targetRef}
          guideTarget={tip === 'target'}
        />
      </Modal>
    </>
  );
}

function StartTip({ practice }: { practice: boolean }) {
  const { t } = useTranslation();
  return practice ? (
    <PracticeTour phase={0} step="start" description={t('inspection.practice.startHint')} />
  ) : (
    <RecordingTip step="start" />
  );
}

function directRecordingTip(state: DirectRecordingView, ready: boolean) {
  if (!state.open || state.pending || state.retained || state.error || state.invalid || state.executors.isError) return;
  if (directRecordingTargetUrl(state.target)) return ready ? 'start' : undefined;
  if (ready || state.executors.isFetching) return 'target';
}

function DirectRecordingFields({
  state,
  onReopen,
  start,
  targetRef,
  guideTarget
}: DirectRecordingDialogProps & {
  start: () => void;
  targetRef: Ref<InputRef>;
  guideTarget: boolean;
}) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <div className={styles.fields}>
      {state.error && <Alert type="error" message={t(state.error)} />}
      {state.retained && !state.pending && <p role="status">{t('inspection.recorder.direct.pendingHint')}</p>}
      {state.practice ? (
        <PracticeIntroduction state={state} id={id} />
      ) : (
        <>
          <label htmlFor={`${id}-target`}>{t('inspection.recorder.direct.target')}</label>
          <Input
            ref={targetRef}
            id={`${id}-target`}
            autoFocus
            inputMode="url"
            autoCapitalize="none"
            spellCheck={false}
            value={state.target}
            maxLength={2048}
            disabled={state.pending || state.retained}
            placeholder="https://example.com/"
            onChange={event => state.setTarget(event.target.value)}
            onPressEnter={event => {
              if (!event.nativeEvent.isComposing) start();
            }}
          />
          {guideTarget && <RecordingTip step="target" />}
          <DirectRecordingCollector id={`${id}-collector`} state={state} />
          <DirectRecordingExecutorStatus state={state} />
          <RecordingCapabilityNotice />
          <DirectRecordingRules target={state.target} active={state.open && !state.pending} />
        </>
      )}
      {state.url && (
        <Button className={styles.reopen ?? ''} disabled={state.pending} onClick={() => onReopen(state.url)}>
          {t('inspection.recorder.reopenTab')}
        </Button>
      )}
    </div>
  );
}

function PracticeIntroduction({ state, id }: { state: DirectRecordingView; id: string }) {
  const { t } = useTranslation();
  const { executors } = state;
  const ready = directRecordingExecutorReady(executors, state.collector);
  const available = executors.data?.filter(item => item.ready) ?? [];
  return (
    <>
      <p>{t('inspection.practice.intro')}</p>
      {executors.isFetching ? (
        <p role="status">{t('inspection.practice.checking')}</p>
      ) : (
        <>
          {!executors.isError && available.length > 1 && <DirectRecordingCollector id={id} state={state} />}
          {!ready && (
            <div role="alert">
              <p>{t('inspection.practice.browserUnavailable')}</p>
              <Button disabled={state.pending} onClick={() => void state.refreshExecutors()}>
                {t('common.retry')}
              </Button>
            </div>
          )}
        </>
      )}
    </>
  );
}
