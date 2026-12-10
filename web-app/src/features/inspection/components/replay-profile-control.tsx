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
import { Alert, Button, Modal, Select } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RecordingTip, RecordingTipDialog } from './recording-tip';
import { PracticeTour } from './practice-tour';
import type { ReplayProfile } from '../model/recording-replay-support';

type ReplayProfileControlProps = {
  profile?: string | undefined;
  origin: string;
  steps?: readonly { type: string; target: string; value?: string | undefined }[] | undefined;
  disabled?: boolean;
  disabledReason?: 'saveDraft' | 'resolveRecovery' | undefined;
  reviewForReturn?: boolean;
  practice?: boolean;
  change: (profile: ReplayProfile) => void;
};

export function ReplayProfileControl(props: ReplayProfileControlProps) {
  const { t } = useTranslation();
  const [review, setReview] = useState(false);
  const disabled = props.disabled ?? false;
  const openReview = () => setReview(true);
  return (
    <>
      {props.reviewForReturn ? (
        <Button
          data-tour-anchor="replay"
          type={disabled ? 'default' : 'primary'}
          disabled={disabled}
          aria-haspopup="dialog"
          onClick={openReview}
        >
          {t('inspection.recorder.direct.reviewReplay')}
        </Button>
      ) : (
        <ReplayProfileSelector {...props} openReview={openReview} />
      )}
      <ReplayProfileReview
        guide={Boolean(props.reviewForReturn)}
        practice={Boolean(props.practice)}
        open={review}
        origin={props.origin}
        steps={props.steps ?? []}
        disabled={disabled}
        close={() => setReview(false)}
        accept={() => {
          props.change('authorized-site-v1');
          setReview(false);
        }}
      />
    </>
  );
}

function ReplayProfileSelector({
  profile,
  disabled = false,
  disabledReason,
  change,
  openReview
}: Pick<ReplayProfileControlProps, 'profile' | 'disabled' | 'disabledReason' | 'change'> & { openReview: () => void }) {
  const { t } = useTranslation();
  const authorized = profile === 'authorized-site-v1';
  return (
    <section aria-label={t('inspection.replayProfile.label')}>
      <Select
        aria-label={t('inspection.replayProfile.label')}
        value={authorized ? 'authorized-site-v1' : 'strict'}
        disabled={disabled}
        options={[
          { value: 'strict', label: t('inspection.replayProfile.strict') },
          { value: 'authorized-site-v1', label: t('inspection.replayProfile.authorized') }
        ]}
        onChange={value => (value === 'authorized-site-v1' ? openReview() : change('strict'))}
      />
      {disabled && disabledReason && <p role="status">{t('inspection.replayProfile.' + disabledReason)}</p>}
      {authorized && (
        <Alert
          type="warning"
          showIcon
          message={t('inspection.replayProfile.authorized')}
          description={t('inspection.replayProfile.risk')}
        />
      )}
    </section>
  );
}

type ReplayReviewProps = {
  open: boolean;
  guide: boolean;
  practice: boolean;
  origin: string;
  steps: readonly { type: string; target: string; value?: string | undefined }[];
  disabled: boolean;
  close: () => void;
  accept: () => void;
};

function ReplayConsentHint({ practice }: { practice: boolean }) {
  const { t } = useTranslation();
  return practice ? (
    <PracticeTour phase={2} step="allow-replay" description={t('inspection.recorder.tips.consent')} />
  ) : (
    <RecordingTip when="review" step="consent" />
  );
}

function ReplayProfileReview({ open, guide, practice, origin, steps, disabled, close, accept }: ReplayReviewProps) {
  const { t } = useTranslation();
  return (
    <RecordingTipDialog open={open}>
      <Modal
        open={open}
        title={t(practice ? 'inspection.practice.replayTitle' : 'inspection.replayProfile.authorized')}
        onCancel={close}
        footer={
          <>
            {open && guide && !disabled && origin && <ReplayConsentHint practice={practice} />}
            <Button
              type="primary"
              data-practice-action={practice ? 'allow-replay' : undefined}
              disabled={disabled || !origin}
              onClick={accept}
            >
              {t(practice ? 'inspection.practice.allowReplay' : 'inspection.replayProfile.accept')}
            </Button>
          </>
        }
      >
        {practice ? (
          <p>{t('inspection.practice.replaySite', { origin })}</p>
        ) : (
          <>
            <Alert type="warning" showIcon message={t('inspection.replayProfile.risk')} />
            <p>{t('inspection.replayProfile.target', { origin: origin || t('inspection.replayProfile.unknown') })}</p>
            <p>{t('inspection.replayProfile.review')}</p>
          </>
        )}
        <ul>
          {steps.map((step, index) => (
            <li key={index}>
              {practice ? t('inspection.recorder.action.' + step.type) + ' · ' : step.type + ': '}
              {step.target}
              {step.type === 'input' ? ` = ${step.value}` : ''}
            </li>
          ))}
        </ul>
        {practice && (
          <details>
            <summary>{t('inspection.practice.replayDetails')}</summary>
            <p>{t('inspection.replayProfile.risk')}</p>
            <p>{t('inspection.replayProfile.review')}</p>
          </details>
        )}
      </Modal>
    </RecordingTipDialog>
  );
}
