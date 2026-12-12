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
import { Button, Select } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { authoringNodeLabel } from '../model/authoring';
import { recordingCheckAssertion, canReviewAssertion } from '../model/recording-review-assertion';
import type { RecordingDraft, RecordingWorkspaceView } from '../model/recording-workspace';
import { RecordingAssertionDialog } from './recording-assertion-dialog';
import styles from './recording-workspace-destination.module.css';
import { RecordingTip } from './recording-tip';

export function RecordingReviewAssertion({ state }: { state: RecordingWorkspaceView }) {
  const { t } = useTranslation();
  const { canvas, recording } = state.draft.content;
  const checks = canvas.nodes.filter(node => node.type === 'naturalCheck');
  const check = checks.find(node => node.id === state.target);
  const disabled = state.busy || !state.writable || state.recovery;
  if (['recording', 'returned', 'imported'].includes(recording.phase)) return null;
  const eligible = canReviewAssertion(recording);
  const single = eligible && checks.length === 1 && Boolean(check);
  return (
    <div className={styles.check} role="group" aria-label={t('inspection.reviewAssertion.expected')}>
      {!single && <CheckChooser state={state} checks={checks} disabled={disabled} />}
      {eligible && (
        <Expectation
          key={JSON.stringify([state.draft.id, recording.runId, state.target])}
          state={state}
          check={check}
          title={single ? authoringNodeLabel(check, t) : ''}
          disabled={disabled || Boolean(state.captureNeedsReview && !state.dirty)}
        />
      )}
    </div>
  );
}

function Expectation({
  state,
  check,
  title,
  disabled
}: {
  state: RecordingWorkspaceView;
  check: RecordingDraft['content']['canvas']['nodes'][number] | undefined;
  title: string;
  disabled: boolean;
}) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const current = check && recordingCheckAssertion(state.draft, check);
  const action = t(assertionAction(current));
  const canEdit = Boolean(check && !disabled);
  return (
    <>
      <div className={styles.expectation}>
        <strong>{t('inspection.reviewAssertion.expected')}</strong>
        <Button data-tour-anchor="assertion" disabled={!canEdit} onClick={() => setEditing(true)}>
          {action}
        </Button>
      </div>
      {canEdit && <RecordingTip when="review" step="assertion" />}
      {title && title !== t('inspection.node.naturalCheck') && <span>{title}</span>}
      {current && <AssertionSummary assertion={current} />}
      {editing && current && (
        <RecordingAssertionDialog
          state={state}
          checkId={state.target}
          initial={current}
          title={action}
          close={() => setEditing(false)}
        />
      )}
    </>
  );
}

function assertionAction(assertion: ReturnType<typeof recordingCheckAssertion> | undefined) {
  return assertion?.target || assertion?.value ? 'inspection.reviewAssertion.edit' : 'inspection.reviewAssertion.add';
}

export function RecordingAssertionSummary({ draft, target }: { draft: RecordingDraft; target: string }) {
  const check = draft.content.canvas.nodes.find(node => node.id === target && node.type === 'naturalCheck');
  return check ? <AssertionSummary assertion={recordingCheckAssertion(draft, check)} /> : null;
}

function AssertionSummary({ assertion }: { assertion: ReturnType<typeof recordingCheckAssertion> }) {
  const { t } = useTranslation();
  if (!assertion.target && !assertion.value) return null;
  return (
    <p className={styles.summary}>
      <strong>{t(`inspection.assertionMode.${assertion.type}`)}</strong> <span>{assertion.target}</span>
      {assertion.type === 'assertRequest' && <> · {assertion.value || t('inspection.assertionTarget.anySuccess')}</>}
    </p>
  );
}

function CheckChooser({
  state,
  checks,
  disabled
}: {
  state: RecordingWorkspaceView;
  checks: RecordingDraft['content']['canvas']['nodes'];
  disabled: boolean;
}) {
  const { t } = useTranslation();
  return (
    <>
      <label>
        <span>{t('inspection.browser.recording.destination')}</span>
        <Select
          data-tour-anchor="destination"
          aria-label={t('inspection.browser.recording.destination')}
          placeholder={t(
            checks.length ? 'inspection.recorder.direct.chooseCheck' : 'inspection.recorder.direct.noChecks'
          )}
          value={checks.find(node => node.id === state.target)?.id ?? null}
          disabled={disabled || !checks.length}
          options={checks.map(node => ({
            value: node.id,
            label: checks.length > 1 ? `${authoringNodeLabel(node, t)} · ${node.id}` : authoringNodeLabel(node, t)
          }))}
          onChange={value => state.change(state.steps, value)}
        />
      </label>
      {!disabled && checks.length > 0 && !checks.some(node => node.id === state.target) && (
        <RecordingTip when="review" step="destination" />
      )}
    </>
  );
}
