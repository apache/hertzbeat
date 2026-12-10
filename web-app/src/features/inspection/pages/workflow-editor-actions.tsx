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
import { RecordingReturnReview } from '../components/recording-return-review';
import { recordingCanvasProfile } from '../model/recording-replay-support';
import { Alert, Button, Input, Tag } from 'antd';
import { PlayCircleOutlined, SaveOutlined } from '@ant-design/icons';
import { useTranslation } from 'react-i18next';
import type { useWorkflowEditor } from '../controller/use-workflow-editor';
import styles from '../components/linear-workflow-editor.module.css';
import { EditorMenu } from './workflow-editor-menu';
import { executionError } from '../model/workflow-presentation';
import { missingPageReadiness } from '../model/workflow-readiness';
import { RecordingTipAction } from '../components/recording-tip';
import { practiceDraftLocale } from '../model/inspection-practice';

export function EditorActions({ editor }: { editor: ReturnType<typeof useWorkflowEditor> }) {
  const { t } = useTranslation();
  const { draft, name, setName, busy, notice, save, trialUncertain } = editor;
  const writeDisabled = busy || trialUncertain || !name.trim();
  return (
    <div className="inspection-flow__primary">
      <Input
        aria-label={t('inspection.workspace.name')}
        placeholder={t('inspection.workspace.name')}
        value={name}
        maxLength={100}
        onChange={event => setName(event.target.value)}
        className="inspection-flow__name"
      />
      <span className={styles.metadata}>
        <Tag>{t('inspection.workflow.draftVersion', { version: draft?.draftVersion ?? 0 })}</Tag>
        <Tag>
          {t(
            recordingCanvasProfile(editor.workflow) === 'authorized-site-v1'
              ? 'inspection.replayProfile.authorized'
              : 'inspection.replayProfile.default'
          )}
        </Tag>
      </span>
      <Button
        className="inspection-flow__save-action"
        icon={<SaveOutlined aria-hidden="true" />}
        disabled={writeDisabled}
        onClick={() => void save('save')}
      >
        {t('inspection.save')}
      </Button>

      <TrialButton editor={editor} />
      <EditorMenu editor={editor} />
      <EditorError editor={editor} />
      {notice && <Tag>{t(notice)}</Tag>}
      {trialUncertain && !busy && <Alert type="warning" message={t('inspection.workflow.trialUncertain')} />}
    </div>
  );
}

function EditorError({ editor }: { editor: ReturnType<typeof useWorkflowEditor> }) {
  const { t } = useTranslation();
  const { error } = editor;
  if (!error) return null;
  const ready = error === 'BROWSER_READINESS_REQUIRED' && missingPageReadiness(editor.workflow);
  if (error === 'BROWSER_READINESS_REQUIRED' && !ready) return null;
  return (
    <Alert
      type="error"
      message={error.startsWith('inspection.') ? t(error) : executionError(t, error)}
      action={
        ready && (
          <Button size="small" onClick={() => editor.focusEditorNode(ready.id)}>
            {t('inspection.reviewAssertion.configureReady')}
          </Button>
        )
      }
    />
  );
}

function TrialButton({ editor }: { editor: ReturnType<typeof useWorkflowEditor> }) {
  const { t } = useTranslation();
  const recording = editor.recording.candidate?.content.recording;
  const practice = editor.practice;
  const guide = showTrialTip(editor);
  const disabled = trialDisabled(editor);
  const awaitingImport = recording?.phase === 'returned' && recording.returnId;
  return (
    <RecordingTipAction step="trial" show={guide} practice={practice === 'imported'}>
      <Button
        data-practice-action={practice && recording?.phase === 'imported' ? 'trial' : undefined}
        type={awaitingImport ? 'default' : 'primary'}
        icon={<PlayCircleOutlined aria-hidden="true" />}
        loading={editor.busy}
        disabled={disabled}
        onClick={() => void editor.save('trial')}
      >
        {t(editor.trialUncertain ? 'inspection.workflow.recoverTrial' : 'inspection.workflow.trialRun')}
      </Button>
    </RecordingTipAction>
  );
}

function trialDisabled(editor: ReturnType<typeof useWorkflowEditor>) {
  return !editor.trialUncertain && (!editor.name.trim() || editor.practice === 'pending');
}
function showTrialTip(editor: ReturnType<typeof useWorkflowEditor>) {
  return (
    editor.recording.candidate?.content.recording.phase === 'imported' &&
    Boolean((editor.recording.canUndo || editor.practice === 'imported') && editor.name.trim()) &&
    studioTipsAvailable(editor) &&
    !missingPageReadiness(editor.workflow)
  );
}

function studioTipsAvailable(editor: ReturnType<typeof useWorkflowEditor>) {
  return (
    !editor.runId &&
    !editor.recordingPanel.id &&
    !editor.directRecording.open &&
    !editor.busy &&
    !editor.error &&
    !editor.recording.error &&
    !editor.trialUncertain &&
    editor.authorization.kind === 'closed' &&
    !editor.scheduleAuthorization.input
  );
}

export function EditorRecordingActions({ editor }: { editor: ReturnType<typeof useWorkflowEditor> }) {
  const { t } = useTranslation();
  return (
    <>
      <RecordingReturnReview
        state={editor.recording}
        onReopen={editor.recordingPanel.open}
        guide={
          studioTipsAvailable(editor) &&
          (!practiceDraftLocale(editor.recording.candidate) || editor.practice === 'pending')
        }
      />
      {!editor.runId && editor.recording.canUndo && (
        <Button disabled={editor.busy || editor.trialUncertain} onClick={editor.recording.undo}>
          {t('inspection.browser.recording.undo')}
        </Button>
      )}
      {editor.recording.error && editor.recording.candidate?.content.recording.phase !== 'returned' && (
        <Alert type="warning" message={t(editor.recording.error)} />
      )}
    </>
  );
}
