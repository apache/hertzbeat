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
import { useState } from 'react';
import { useWorkflowUnsavedNavigation } from '../controller/use-workflow-unsaved-navigation';
import { Button, Spin } from 'antd';
import { RouteStateFrame } from '@/shared/route-state/route-state';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router-dom';
import { useRecordingSource } from '../controller/use-recording-source';
import { useRecordingWorkspace } from '../controller/use-recording-workspace';
import { PracticeAccount } from './practice-account';
import { RecordingAuthentication } from '../components/recording-authentication';
import { RecordingCredentialDialogPage } from './recording-credential-dialog';
import { RecordingWorkspace } from '../components/recording-workspace';
import type { RecordingCreatorHandoff, RecordingDraft } from '../model/recording-workspace';
import { inspectionRoutePaths } from '@/shared/navigation/app-paths';

export function InspectionRecordingWorkspacePage() {
  const { recordingId = '' } = useParams();
  const [dirty, setDirty] = useState(false);
  useWorkflowUnsavedNavigation(() => dirty);
  return <InspectionRecordingPanel recordingId={recordingId} onAssertionDirty={setDirty} />;
}
type RecordingPanelProps = {
  recordingId: string;
  handoff?: RecordingCreatorHandoff | undefined;
  back?: (() => void) | undefined;
  onAssertionDirty?: ((dirty: boolean) => void) | undefined;
};
export function InspectionRecordingPanel({ recordingId, handoff, back, onAssertionDirty }: RecordingPanelProps) {
  const { t } = useTranslation();
  const source = useRecordingSource(recordingId);
  if (source.error)
    return (
      <RouteStateFrame
        kind="error"
        title={t(source.error)}
        action={
          <Button {...(back ? { onClick: back } : { href: inspectionRoutePaths.list })}>{t('common.back')}</Button>
        }
      />
    );
  if (source.loading || !source.draft)
    return (
      <div role="status">
        <Spin /> {t('inspection.recorder.preparingTab')}
      </div>
    );
  return (
    <LoadedRecording
      key={`${source.owner}:${recordingId}`}
      owner={source.owner}
      draft={source.draft}
      handoff={handoff}
      onAssertionDirty={onAssertionDirty}
      back={back}
    />
  );
}
function LoadedRecording({
  owner,
  draft,
  handoff,
  back,
  onAssertionDirty
}: Omit<RecordingPanelProps, 'recordingId'> & {
  owner: string;
  draft: RecordingDraft;
}) {
  const state = useRecordingWorkspace(owner, draft, handoff);
  return (
    <RecordingWorkspace
      state={{ ...state, ...(back ? { backToEditor: back } : {}), onAssertionDirty }}
      renderPracticeAccount={(locale, enabled) => <PracticeAccount locale={locale} state={state} enabled={enabled} />}
      authentication={
        <RecordingAuthentication
          state={state}
          renderCredentialDialog={props => <RecordingCredentialDialogPage {...props} />}
        />
      }
    />
  );
}
