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
import { Alert, Button, Select } from 'antd';
import { recordingHasDraftOnlySteps } from '../model/recording-replay-support';
import { useTranslation } from 'react-i18next';
import type { BrowserRecordingView } from '../model/browser-recording';
import styles from './browser-workspace-drawer.module.css';

export function BrowserRecordingReview({
  recording,
  held,
  busy
}: {
  recording: BrowserRecordingView;
  held: boolean;
  busy: boolean;
}) {
  const { t } = useTranslation();
  const { phase, steps, target, targets } = recording;
  return (
    <section className={styles.recording} aria-label={t('inspection.browser.recording.title')}>
      <h3>{t('inspection.browser.recording.title')}</h3>
      <p>{t('inspection.browser.recording.hint')}</p>
      <div className={styles.controls}>
        {phase === 'recording' ? (
          <Button disabled={busy || !held} onClick={() => void recording.stop()}>
            {t('inspection.browser.recording.stop')}
          </Button>
        ) : (
          <Button disabled={busy || !held || phase === 'review'} onClick={() => void recording.start()}>
            {t('inspection.browser.recording.start')}
          </Button>
        )}
        {phase === 'recording' && <span role="status">{t('inspection.browser.recording.active')}</span>}
      </div>
      {phase === 'review' && (
        <>
          <ReviewSteps steps={steps} />
          <DraftOnlyNotice steps={steps} initialOrigin={recording.initialOrigin} />
          <div className={styles.controls}>
            <Select
              aria-label={t('inspection.browser.recording.destination')}
              placeholder={t('inspection.browser.recording.destination')}
              value={target || null}
              options={targets.map(item => ({ value: item.id, label: item.label }))}
              onChange={recording.select}
              disabled={busy}
            />
            <Button
              type="primary"
              disabled={recordingInsertDisabled(busy, target, steps, recording.initialOrigin)}
              onClick={recording.insert}
            >
              {t('inspection.browser.recording.insert')}
            </Button>
            <Button disabled={busy} onClick={recording.discard}>
              {t('inspection.browser.recording.discard')}
            </Button>
          </div>
          {!targets.length && <p>{t('inspection.browser.recording.noDestination')}</p>}
        </>
      )}
      {phase === 'inserted' && <p role="status">{t('inspection.browser.recording.inserted')}</p>}
      {recording.error && <Alert type="warning" showIcon message={t(recording.error)} />}
    </section>
  );
}

function ReviewSteps({ steps }: { steps: BrowserRecordingView['steps'] }) {
  const { t } = useTranslation();
  return (
    <ol>
      {steps.map((step, index) => (
        <li key={index}>
          {step.sourceOrigin && <span>{step.sourceOrigin} · </span>}
          {t(`inspection.browser.recording.${step.type}`, {
            target: step.target,
            value: 'value' in step ? step.value : ''
          })}
          {step.type === 'navigate' && step.navigationOrigin && (
            <span> · {t('inspection.recorder.navigationOrigin', { origin: step.navigationOrigin })}</span>
          )}
          {'navigation' in step && step.navigation && (
            <>
              {' '}
              ·{' '}
              {t('inspection.browser.recording.arrival', { path: `${step.navigationOrigin ?? ''}${step.navigation}` })}
            </>
          )}
        </li>
      ))}
    </ol>
  );
}

function recordingInsertDisabled(
  busy: boolean,
  target: string,
  steps: BrowserRecordingView['steps'],
  initialOrigin?: string
) {
  return busy || !target || recordingHasDraftOnlySteps(steps, false, initialOrigin);
}
function DraftOnlyNotice({
  steps,
  initialOrigin
}: {
  steps: BrowserRecordingView['steps'];
  initialOrigin?: string | undefined;
}) {
  const { t } = useTranslation();
  return recordingHasDraftOnlySteps(steps, false, initialOrigin) ? (
    <Alert type="warning" message={t('inspection.recorder.draftOnly')} />
  ) : null;
}
