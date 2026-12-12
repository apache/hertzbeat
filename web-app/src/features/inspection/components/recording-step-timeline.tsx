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
import { Fragment, useState } from 'react';
import { ArrowDownOutlined, ArrowUpOutlined, DeleteOutlined, RightOutlined } from '@ant-design/icons';
import { DisclosureContent } from '@/shared/disclosure/disclosure-content';
import { Button, Empty, Tooltip } from 'antd';
import { useTranslation } from 'react-i18next';
import type { RecordedStep } from '../model/browser-actions';
import { RecordingStepFields } from './recording-step-fields';
import styles from './recording-step-timeline.module.css';

type RecordingStepTimelineProps = {
  steps: RecordedStep[];
  emptyMessage: string;
  disabled: boolean;
  lockedPrefix?: number;
  change: (steps: RecordedStep[]) => void;
};

export function RecordingStepTimeline({
  steps,
  emptyMessage,
  disabled,
  lockedPrefix = 0,
  change
}: RecordingStepTimelineProps) {
  const { t } = useTranslation();
  const [selection, select] = useState(0);
  const selected = Math.min(selection, steps.length - 1);
  const move = (from: number, to: number) => {
    const next = [...steps];
    [next[from], next[to]] = [next[to]!, next[from]!];
    select(to);
    change(next);
  };
  if (!steps.length)
    return (
      <div className={styles.empty}>
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t(emptyMessage)} />
      </div>
    );
  return (
    <ol className={styles.timeline}>
      {steps.map((step, index) => (
        <Fragment key={index}>
          {lockedPrefix > 0 && index === lockedPrefix && (
            <li className={styles.authenticationBoundary} role="separator">
              {t('inspection.recorder.authentication.businessActions')}
            </li>
          )}
          <TimelineStep
            step={step}
            index={index}
            selected={selected === index}
            disabled={disabled || index < lockedPrefix}
            change={value => change(steps.map((item, row) => (row === index ? value : item)))}
            select={() => select(index)}
            actions={
              <StepActions
                disabled={disabled || index < lockedPrefix}
                firstEditable={lockedPrefix}
                index={index}
                total={steps.length}
                up={() => move(index, index - 1)}
                down={() => move(index, index + 1)}
                remove={() => change(steps.filter((_, row) => row !== index))}
              />
            }
          />
        </Fragment>
      ))}
    </ol>
  );
}

function TimelineStep({
  step,
  index,
  selected,
  disabled,
  change,
  select,
  actions
}: {
  step: RecordedStep;
  index: number;
  selected: boolean;
  disabled: boolean;
  change: (step: RecordedStep) => void;
  select: () => void;
  actions: React.ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <li data-selected={selected || undefined}>
      <button type="button" className={styles.summary} aria-expanded={selected} onClick={select}>
        <span className={styles.number}>{index + 1}</span>
        <span className={styles.label}>
          <strong>{t(`inspection.recorder.action.${step.type}`)}</strong>
          <span>{step.sourceOrigin ? `${step.sourceOrigin} · ${step.target}` : step.target}</span>
          {step.navigationOrigin && (
            <span>{t('inspection.recorder.navigationOrigin', { origin: step.navigationOrigin })}</span>
          )}
        </span>
        <RightOutlined data-hb-disclosure-chevron aria-hidden />
      </button>
      <DisclosureContent open={selected}>
        <div className={styles.details}>
          <RecordingStepFields step={step} disabled={disabled} change={change} />
          {actions}
        </div>
      </DisclosureContent>
    </li>
  );
}

function StepActions({
  disabled,
  index,
  firstEditable,
  total,
  up,
  down,
  remove
}: {
  disabled: boolean;
  index: number;
  firstEditable: number;
  total: number;
  up: () => void;
  down: () => void;
  remove: () => void;
}) {
  return (
    <div className={styles.actions}>
      <StepAction
        name="inspection.recorder.moveUp"
        icon={<ArrowUpOutlined />}
        disabled={disabled || index === firstEditable}
        click={up}
      />
      <StepAction
        name="inspection.recorder.moveDown"
        icon={<ArrowDownOutlined />}
        disabled={disabled || index === total - 1}
        click={down}
      />
      <StepAction name="inspection.removeOperation" icon={<DeleteOutlined />} disabled={disabled} click={remove} />
    </div>
  );
}

function StepAction({
  name,
  icon,
  disabled,
  click
}: {
  name: string;
  icon: React.ReactNode;
  disabled: boolean;
  click: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Tooltip title={t(name)}>
      <Button type="text" aria-label={t(name)} icon={icon} disabled={disabled} onClick={click} />
    </Tooltip>
  );
}
