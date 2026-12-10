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
import { Alert, Modal } from 'antd';
import { useLayoutEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { practiceDraftLocale } from '../model/inspection-practice';
import { reviewAssertionError, type ReviewAssertion } from '../model/browser-assertion';
import { AssertionModeField, AssertionTargetFields } from './assertion-input-fields';
import type { RecordingWorkspaceView } from '../model/recording-workspace';
import { RecordingAssertionPicker } from './recording-assertion-picker';
import { PracticeTour } from './practice-tour';
import { RecordingTip, RecordingTipDialog } from './recording-tip';
import styles from './recording-workspace-destination.module.css';

type Props = {
  state: RecordingWorkspaceView;
  checkId: string;
  initial: ReviewAssertion;
  title: string;
  close: () => void;
};

function useAssertionEdit({ state, checkId, initial, close }: Props) {
  const [original] = useState(initial);
  const [draft, setDraft] = useState(initial);
  const dirty = JSON.stringify(original) !== JSON.stringify(draft);
  const notify = state.onAssertionDirty;
  useLayoutEffect(() => {
    notify?.(dirty);
    return () => notify?.(false);
  }, [dirty, notify]);
  const blocked = !state.writable || state.recovery || state.busy || Boolean(state.captureNeedsReview && !state.dirty);
  const conflict = JSON.stringify(original) !== JSON.stringify(initial);
  const saveBlocked = blocked || conflict || Boolean(reviewAssertionError(draft));
  const save = async () => {
    if (saveBlocked) return;
    if (await state.saveAssertion(checkId, { ...draft, target: draft.target.trim() })) close();
  };
  return { original, draft, setDraft, dirty, blocked, conflict, saveBlocked, save };
}

export function RecordingAssertionDialog(props: Props) {
  const { state, title, close } = props;
  const { t } = useTranslation();
  const { original, draft, setDraft, dirty, blocked, conflict, saveBlocked, save } = useAssertionEdit(props);
  return (
    <RecordingTipDialog open>
      <Modal
        open
        centered
        title={title}
        onCancel={() => {
          if (!state.busy) close();
        }}
        maskClosable={false}
        keyboard={!dirty && !state.busy}
        closable={!state.busy}
        cancelButtonProps={{ disabled: state.busy }}
        okText={t('inspection.reviewAssertion.save')}
        cancelText={t('common.cancel')}
        okButtonProps={{ disabled: saveBlocked, ...{ 'data-tour-anchor': 'save-assertion' } }}
        confirmLoading={state.busy}
        onOk={() => void save()}
        footer={buttons => (
          <>
            {!saveBlocked && !state.error && <RecordingTip step="save" when="review" />}
            {buttons}
          </>
        )}
      >
        <div className={styles.editor}>
          <AssertionModeField
            mode={draft.type}
            disabled={blocked}
            onChange={type => setDraft(type === original.type ? original : { type, target: '' })}
          />
          <AssertionTargetFields
            mode={draft.type}
            target={draft.target}
            status={draft.value}
            disabled={blocked}
            onTarget={target => setDraft({ ...draft, target })}
            onStatus={value => setDraft({ type: draft.type, target: draft.target, ...(value ? { value } : {}) })}
          />
          {!blocked && !conflict && !state.error && saveBlocked && <RecordingTip when="review" step="expectation" />}
          <LiveAssertionPicker state={state} draft={draft} accept={setDraft} blocked={blocked || conflict} />
          {(conflict || state.error) && (
            <Alert type="warning" showIcon message={t(conflict ? 'inspection.recorder.conflict' : state.error)} />
          )}
        </div>
      </Modal>
    </RecordingTipDialog>
  );
}

function PracticeTextHint({ text }: { text: string }) {
  const { t } = useTranslation();
  return text === 'edge-gateway' ? (
    <PracticeTour phase={2} step="save-assertion" description={t('inspection.recorder.tips.save')} />
  ) : (
    <PracticeTour phase={2} step="manual" description={t('inspection.practice.manualText')} />
  );
}

function canPickAssertion(browser: RecordingWorkspaceView['browser'], draft: ReviewAssertion, blocked: boolean) {
  return (
    !blocked &&
    browser.held &&
    !browser.inputBlocked &&
    !browser.busy &&
    !browser.desktop &&
    !browser.authentication &&
    (draft.type === 'assertText' || draft.type === 'assertElement')
  );
}
function LiveAssertionPicker({
  state,
  draft,
  accept,
  blocked
}: {
  state: RecordingWorkspaceView;
  draft: ReviewAssertion;
  accept: (value: ReviewAssertion) => void;
  blocked: boolean;
}) {
  const practice = Boolean(practiceDraftLocale(state.draft) && !blocked && !state.error && draft.type === 'assertText');
  const browser = state.browser;
  const page = browser.page;
  const pickable = canPickAssertion(browser, draft, blocked) && page?.status === 'live' && page.pick;
  const text = draft.target.trim();
  const manual = practice && (!pickable || text !== '');
  return (
    <>
      {manual && <PracticeTextHint text={text} />}
      {pickable && (
        <RecordingAssertionPicker
          key={JSON.stringify([
            state.domainApprovalClientId,
            browser.scope,
            browser.continuity,
            page.frame.leaseId,
            page.frame.id,
            page.frame.width,
            page.frame.height,
            draft.type,
            draft.target
          ])}
          practice={practice && !text}
          frame={page.frame}
          pick={pickable}
          accept={accept}
        />
      )}
    </>
  );
}
