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
import type { WorkflowJSON } from '@flowgram.ai/free-layout-editor';
import { ApartmentOutlined, RightOutlined } from '@ant-design/icons';
import { Button } from 'antd';
import { DisclosureContent } from '@/shared/disclosure/disclosure-content';
import { useEffect, useId, useRef, useState } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { assertionMode } from '../model/browser-assertion';
import { nodeTitle } from '../model/workflow-presentation';
import { basicReadySelector, hasPageReadiness, readinessFields } from '../model/workflow-readiness';
import { linearNodeData, type LinearStep } from '../flowgram/linear-workflow';
import { managedLogin, savedSessionRef } from '../flowgram/login-mode';
import { safeText } from '../flowgram/node-field-values';
import { LinearStepFields } from './linear-step-fields';
import styles from './linear-workflow-editor.module.css';

type Props = {
  workflow: WorkflowJSON;
  steps: LinearStep[];
  focusNode?: string | undefined;
  update: (step: LinearStep, fields: Record<string, unknown>) => void;
  openCanvas: (nodeId?: string) => void;
};
const rowKey = (step: LinearStep) => JSON.stringify([step.node.id, step.kind === 'operation' ? step.index : null]);

function missingPrerequisite(steps: LinearStep[]) {
  return steps.find(({ node }) => {
    const data = linearNodeData(node);
    if (node.type === 'openPage') return !safeText(data.targetUrl).trim();
    return node.type === 'pageReady' && !hasPageReadiness(data);
  });
}

function focusStep(list: HTMLOListElement | null, nodeId: string) {
  const row = Array.from(list?.querySelectorAll<HTMLButtonElement>('button[data-node-id]') ?? []).find(
    button => button.dataset.nodeId === nodeId
  );
  row?.focus();
}

export function LinearWorkflowEditor({ workflow, steps, focusNode, update, openCanvas }: Props) {
  const { t } = useTranslation();
  const list = useRef<HTMLOListElement>(null);
  const missing = missingPrerequisite(steps);
  const [expanded, setExpanded] = useState(() => {
    const row = steps.find(step => step.node.id === focusNode) ?? missing;
    return row && rowKey(row);
  });
  useEffect(() => {
    if (focusNode) focusStep(list.current, focusNode);
  }, [focusNode]);
  return (
    <section className={styles.surface} aria-label={t('inspection.linear.steps')}>
      <div className={styles.sheet}>
        <header className={styles.heading}>
          <h2>{t('inspection.linear.steps')}</h2>
          <Button icon={<ApartmentOutlined />} onClick={() => openCanvas()}>
            {t('inspection.recorder.direct.advancedCanvas')}
          </Button>
        </header>
        <ol ref={list} className={styles.steps}>
          {steps.map((step, index) => (
            <StepRow
              key={rowKey(step)}
              step={step}
              number={index + 1}
              expanded={expanded === rowKey(step)}
              toggle={() => setExpanded(current => (current === rowKey(step) ? undefined : rowKey(step)))}
              openCanvas={openCanvas}
              workflow={workflow}
              update={update}
            />
          ))}
        </ol>
      </div>
    </section>
  );
}

function StepRow({
  step,
  number,
  expanded,
  toggle,
  openCanvas,
  workflow,
  update
}: Pick<Props, 'openCanvas' | 'workflow' | 'update'> & {
  step: LinearStep;
  number: number;
  expanded: boolean;
  toggle: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { title, summary } = describeStep(t, step);
  return (
    <li className={styles.step} data-expanded={expanded}>
      <button
        type="button"
        className={styles.row}
        data-node-id={step.node.id}
        aria-expanded={expanded}
        aria-controls={id}
        onClick={toggle}
      >
        <span className={styles.number} aria-hidden="true">
          {number}
        </span>
        <span className={styles.title}>{title}</span>
        <span className={styles.summary}>{summary}</span>
        <RightOutlined className={styles.chevron} data-hb-disclosure-chevron aria-hidden="true" />
      </button>
      <DisclosureContent open={expanded} id={id}>
        <div className={styles.fields}>
          <LinearStepFields step={step} workflow={workflow} update={fields => update(step, fields)} />
          <Button size="small" className={styles.settings!} onClick={() => openCanvas(step.node.id)}>
            {t(step.node.type === 'signIn' ? 'inspection.linear.signInSettings' : 'inspection.linear.nodeSettings')}
          </Button>
        </div>
      </DisclosureContent>
    </li>
  );
}

function describeStep(t: TFunction, step: LinearStep) {
  const { node } = step;
  const data = linearNodeData(node);
  const title = nodeTitle(t, node.id, String(node.type), data);
  if (step.kind === 'operation')
    return {
      title: t(
        step.operation.kind === 'wait' ? 'inspection.waitFor' : `inspection.recorder.action.${step.operation.kind}`
      ),
      summary: [safeText(data.title), step.operation.target].filter(Boolean).join(' · ')
    };
  if (step.kind === 'reports')
    return {
      title: t('inspection.node.report'),
      summary: [step.pass, step.fail]
        .map(
          (leaf, i) =>
            `${t(i === 0 ? 'inspection.branchPass' : 'inspection.branchFail')} → ${nodeTitle(t, leaf.id, 'report', linearNodeData(leaf))}`
        )
        .join(' · ')
    };
  if (node.type === 'naturalCheck') return { title, summary: assertionSummary(t, data) };
  if (node.type === 'pageReady')
    return {
      title,
      summary:
        readinessFields
          .map(key =>
            key === 'readySelector' && data[key] === basicReadySelector
              ? t('inspection.reviewAssertion.basicReady')
              : safeText(data[key])
          )
          .filter(Boolean)
          .join(' · ') || t('inspection.linear.readinessNeeded')
    };
  if (node.type === 'signIn') {
    if (savedSessionRef(data)) return { title, summary: t('inspection.recorder.authentication.saved') };
    if (managedLogin(data)) return { title, summary: t('inspection.recorder.authentication.credentialConfigured') };
    return { title, summary: t('inspection.linear.signInSettings') };
  }
  return { title, summary: safeText(data.targetUrl) };
}

function assertionSummary(t: TFunction, data: Record<string, unknown>) {
  const mode = assertionMode(data.assertionMode);
  if (!mode) return t('inspection.execution.error.INVALID_ASSERTION_MODE');
  const target = safeText(mode === 'assert' ? data.prompt : data[mode]);
  return [t(`inspection.assertionMode.${mode}`), target, mode === 'assertRequest' && safeText(data.assertRequestStatus)]
    .filter(Boolean)
    .join(' · ');
}
