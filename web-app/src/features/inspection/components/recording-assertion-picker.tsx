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
import { Button } from 'antd';
import { useState } from 'react';
import { PracticeTour } from './practice-tour';
import { useTranslation } from 'react-i18next';
import { remotePagePoint } from '@/shared/remote-browser/remote-page-input';
import { assertionTargetError, type ReviewAssertion } from '../model/browser-assertion';
import type { RecordingAssertionTarget, RecordingPageFrame, RecordingPagePick } from '../model/recording-page-protocol';
import styles from './recording-workspace-destination.module.css';

type Props = {
  practice?: boolean;
  frame: RecordingPageFrame;
  pick: RecordingPagePick;
  accept: (value: ReviewAssertion) => void;
};

export function RecordingAssertionPicker(props: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return open ? (
    <PickPreview {...props} cancel={() => setOpen(false)} />
  ) : (
    <>
      {props.practice && <PracticeTour phase={2} step="pick" description={t('inspection.practice.expectation')} />}
      <Button data-tour-anchor="pick" onClick={() => setOpen(true)}>
        {t('inspection.reviewAssertion.pick')}
      </Button>
    </>
  );
}

function pickChoices(result: RecordingAssertionTarget | undefined) {
  return (
    [
      { type: 'assertText', target: result?.text ?? '' },
      { type: 'assertElement', target: result?.selector ?? '' }
    ] as const
  ).filter(choice => !assertionTargetError(choice.type, choice.target));
}

function PickPreview({ frame, pick, accept, cancel, practice }: Props & { cancel: () => void }) {
  const { t } = useTranslation();
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<RecordingAssertionTarget>();
  const choices = pickChoices(result);

  const pickAt = async (point: { x: number; y: number }) => {
    setResult(undefined);
    setPending(true);
    try {
      setResult((await pick(frame, point)) ?? {});
    } catch {
      setResult({});
    } finally {
      setPending(false);
    }
  };
  return (
    <div className={styles.picker}>
      {practice ? (
        <PracticePickHint result={result} empty={Boolean(result && !choices.length)} />
      ) : (
        <span>{t('inspection.reviewAssertion.pickPoint')}</span>
      )}
      <PickImage frame={frame} pending={pending} pickAt={pickAt} failed={() => setResult({})} />
      {result && !choices.length && <span role="status">{t('inspection.reviewAssertion.manual')}</span>}
      {choices.map(({ type, target }) => (
        <div key={type} className={styles.choice}>
          <span>
            <strong>{t(`inspection.assertionMode.${type}`)}</strong> {target}
          </span>
          <Button
            data-tour-anchor={type === 'assertText' ? 'accept-text' : undefined}
            size="small"
            onClick={() => accept({ type, target })}
          >
            {t('inspection.reviewAssertion.use')}
          </Button>
        </div>
      ))}
      <Button size="small" onClick={cancel}>
        {t('inspection.reviewAssertion.stopPicking')}
      </Button>
    </div>
  );
}

function PracticePickHint({ result, empty }: { result: RecordingAssertionTarget | undefined; empty: boolean }) {
  const { t } = useTranslation();
  if (empty) return <PracticeTour phase={2} step="manual" description={t('inspection.practice.manualText')} />;
  const match = result?.text === 'edge-gateway';
  return (
    <PracticeTour
      phase={2}
      step={match ? 'accept-text' : 'pick-point'}
      description={t(match ? 'inspection.practice.acceptText' : 'inspection.practice.pickPoint')}
    />
  );
}
function PickImage({
  frame,
  pending,
  pickAt,
  failed
}: {
  frame: RecordingPageFrame;
  pending: boolean;
  pickAt: (point: { x: number; y: number }) => Promise<void>;
  failed: () => void;
}) {
  const { t } = useTranslation();
  const [loaded, setLoaded] = useState(false);
  return (
    <button
      data-tour-anchor="pick-point"
      type="button"
      className={styles.preview}
      aria-label={t('inspection.reviewAssertion.pickPoint')}
      disabled={!loaded || pending}
      style={{ maxWidth: `min(100%, ${(40 * frame.width) / frame.height}vh)` }}
      onClick={event => {
        const point = remotePagePoint(event.currentTarget, event, frame);
        if (point && event.detail) void pickAt(point);
      }}
    >
      <img
        src={`data:image/jpeg;base64,${frame.image}`}
        alt={t('inspection.browser.snapshot')}
        draggable={false}
        onLoad={() => setLoaded(true)}
        onError={() => {
          setLoaded(false);
          failed();
        }}
      />
    </button>
  );
}
