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
import { useContext, useState } from 'react';
import { Button } from 'antd';
import { useTranslation } from 'react-i18next';
import { useCredentialRevision } from '@/features/credentials';
import type { SupportedLocale } from '@/core/i18n/locale';
import type { RecordingWorkspaceView } from '../model/recording-workspace';
import type { RecordingAuthentication } from '../model/recording-authentication';
import type { RenderPracticeAccount } from '../model/inspection-practice';
import { practiceRecordingStage } from '../model/practice-recording-stage';
import { TipContext } from './recording-tip-context';
import { useRecordingFill } from './use-recording-fill';
import { PracticeTour } from './practice-tour';
import styles from './practice-recording-guide.module.css';

type Props = {
  state: RecordingWorkspaceView;
  locale: SupportedLocale;
  renderAccount?: RenderPracticeAccount | undefined;
};
type Stage = ReturnType<typeof practiceRecordingStage>;
export function PracticeRecordingGuide(props: Props) {
  const surface = practiceSurface(props.state);
  const confirmed = useConfirmedFields(props.state, surface);
  return <GuideContent key={surface} {...props} confirmed={confirmed} />;
}

function practiceSurface({ browser, draft, writable, domainApprovalClientId }: RecordingWorkspaceView) {
  const page = browser.page;
  const frame = page?.credentialSurface ?? (page?.status === 'live' ? page.frame : undefined);
  return JSON.stringify([
    draft.id,
    draft.content.recording.runId,
    draft.content.recording.authentication?.credentialRef,
    domainApprovalClientId,
    browser.continuity,
    browser.scope,
    browser.held,
    writable,
    frame?.id,
    frame?.leaseId
  ]);
}

function useConfirmedFields({ draft, browser, writable }: RecordingWorkspaceView, surface: string) {
  const credential = recordedFieldsCredential(draft.content.recording.authentication);
  const live = writable && browser.held && browser.page?.status === 'live';
  const [stamp, setStamp] = useState('');
  // Field markers can outlive the document in which the fill was confirmed.
  if (!credential && stamp) setStamp('');
  if (credential && live && !stamp) setStamp(surface);
  return Boolean(credential && stamp === surface);
}

function recordedFieldsCredential(auth?: RecordingAuthentication) {
  if (auth?.actions?.includes('username') && auth.actions.includes('password')) return auth.credentialRef;
}

function GuideContent({ state, locale, renderAccount, confirmed }: Props & { confirmed: boolean }) {
  const { t } = useTranslation();
  const approval = useContext(TipContext)?.approvalNotice ?? false;
  const fill = useRecordingFill(state.fillCredential);
  const stage = practiceRecordingStage(state, locale, approval, confirmed || fill.filled === true);
  const current = practiceStep(state, stage);
  const recording = state.draft.content.recording;
  return (
    <section data-inspection-practice-guide data-practice-stage={stage} className={styles.practice}>
      <strong aria-current="step">
        {current + 1} / 4 · {t('inspection.practice.steps.' + current)}
      </strong>
      {recording.authentication?.credentialRef && <BoundAccount reference={recording.authentication.credentialRef} />}
      <Instruction stage={stage} phase={current} fill={fill} />
      {showAccountForm(state, stage) && renderAccount?.(locale, stage === 'account')}
    </section>
  );
}
function showAccountForm(state: RecordingWorkspaceView, stage: Stage) {
  const { authentication, phase } = state.draft.content.recording;
  return (
    !authentication?.credentialRef &&
    phase === 'recording' &&
    (stage === 'account' || Boolean(state.browser.page?.credentialSurface))
  );
}
function practiceStep(state: RecordingWorkspaceView, stage: Stage) {
  const { phase } = state.draft.content.recording;
  if (phase === 'returned' || phase === 'imported') return 3;
  if (phase === 'review') return 2;
  return stage === 'monitors' || stage === 'stop' ? 1 : 0;
}
const stageKeys: Partial<Record<Stage, string>> = {
  unavailable: 'inspection.recorder.fill.UNAVAILABLE',
  refresh: 'inspection.browser.refresh',
  claim: 'inspection.recorder.claim',
  take: 'inspection.recorder.browserStartHint',
  record: 'inspection.browser.recording.start',
  restart: 'inspection.recorder.browserClosed',
  saveDraft: 'inspection.recorder.direct.saveBeforeReview',
  editor: 'inspection.recorder.tips.editor',
  destination: 'inspection.recorder.tips.destination',
  replay: 'inspection.recorder.tips.replay',
  prepare: 'inspection.recorder.tips.prepare'
};
function Instruction({
  stage,
  phase,
  fill
}: {
  stage: Stage;
  phase: number;
  fill: ReturnType<typeof useRecordingFill>;
}) {
  const { t } = useTranslation();
  if (stage === 'account' || stage === 'paused') return null;
  const description = t(stageKeys[stage] ?? 'inspection.practice.' + stage);
  if (stage === 'opening' || stage === 'unavailable') return <p role="status">{description}</p>;
  if (stage === 'fill') return <PracticeFill fill={fill} description={description} />;
  const website = stage === 'submit' || stage === 'monitors';
  return (
    <PracticeTour
      phase={phase}
      step={stage}
      anchor={website ? 'website' : stage}
      placement={website ? 'left' : stage === 'stop' || stage === 'record' ? 'bottom' : 'right'}
      description={description}
    />
  );
}
function PracticeFill({ fill, description }: { fill: ReturnType<typeof useRecordingFill>; description: string }) {
  const { t } = useTranslation();
  return (
    <>
      {fill.error ? (
        <p role="alert">{t(fill.error, { defaultValue: t('inspection.recorder.fill.UNCONFIRMED') })}</p>
      ) : (
        !fill.busy && <PracticeTour phase={0} step="fill" description={description} placement="bottom" />
      )}
      <Button
        data-practice-action="fill"
        type="primary"
        size="small"
        loading={fill.busy === true}
        onClick={() => void fill.submit()}
      >
        {t('inspection.recorder.fill.action')}
      </Button>
    </>
  );
}
function BoundAccount({ reference }: { reference: string }) {
  const { t } = useTranslation();
  const { data } = useCredentialRevision(reference);
  return data?.name ? (
    <p>
      {t('inspection.practice.savedAccount')} · <strong>{data.name}</strong>
    </p>
  ) : null;
}
