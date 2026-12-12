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
import { Checkbox, Input, InputNumber } from 'antd';
import { useTranslation } from 'react-i18next';
import type { RecordedStep, RecordingStepFieldProps } from '../model/browser-actions';
import { RecordingLocatorFields } from './recording-locator-fields';

export function RecordingStepControlFields({ step, disabled, change }: RecordingStepFieldProps) {
  const { t } = useTranslation();
  if (step.type === 'scroll' || step.type === 'drag')
    return <RecordingPositionFields step={step} disabled={disabled} change={change} />;
  if (step.type === 'dragdrop') return <RecordingDestinationFields step={step} disabled={disabled} change={change} />;
  if (step.type === 'check')
    return (
      <Checkbox
        checked={step.checked}
        disabled={disabled}
        onChange={event => change({ ...step, checked: event.target.checked })}
      >
        {t('inspection.recorder.fields.checked')}
      </Checkbox>
    );
  if (step.type === 'key')
    return (
      <label>
        {t('inspection.recorder.fields.key')}
        <Input value={step.key} readOnly disabled={disabled} />
      </label>
    );
  return null;
}

function RecordingPositionFields({
  step,
  disabled,
  change
}: RecordingStepFieldProps & {
  step: Extract<RecordedStep, { type: 'scroll' | 'drag' }>;
}) {
  const { t } = useTranslation();
  const coordinates = step.type === 'scroll' ? { x: step.x, y: step.y } : { dx: step.dx, dy: step.dy };
  return Object.entries(coordinates).map(([axis, position]) => (
    <label key={axis}>
      {t(`inspection.recorder.fields.${axis}`)}
      <InputNumber
        aria-label={t(`inspection.recorder.fields.${axis}`)}
        value={position}
        disabled={disabled}
        min={step.type === 'scroll' ? 0 : -4096}
        max={step.type === 'scroll' ? 1_000_000 : 4096}
        onChange={value => {
          if (value !== null) change({ ...step, [axis]: value });
        }}
      />
    </label>
  ));
}

function RecordingDestinationFields({
  step,
  disabled,
  change
}: RecordingStepFieldProps & {
  step: Extract<RecordedStep, { type: 'dragdrop' }>;
}) {
  const { t } = useTranslation();
  return (
    <>
      <label>
        {t('inspection.recorder.fields.destination')}
        <Input
          value={step.destination.name}
          disabled={disabled || step.destination.kind === 'page'}
          maxLength={200}
          onChange={event => change({ ...step, destination: { ...step.destination, name: event.target.value } })}
        />
      </label>
      <RecordingLocatorFields
        locator={step.destination}
        disabled={disabled}
        destination
        change={destination => change({ ...step, destination })}
      />
    </>
  );
}
