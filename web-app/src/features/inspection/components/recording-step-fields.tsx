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
import { Input } from 'antd';
import { useTranslation } from 'react-i18next';
import { ordinaryInputTarget, type RecordingStepFieldProps } from '../model/browser-actions';
import { reviseRecordedTarget } from '../model/recording-workspace';
import { RecordingLocatorFields } from './recording-locator-fields';
import { RecordingStepControlFields } from './recording-step-control-fields';
import styles from './recording-step-editor.module.css';

export function RecordingStepFields({ step, disabled, change }: RecordingStepFieldProps) {
  const { t } = useTranslation();
  const locator = 'locator' in step ? step.locator : undefined;
  return (
    <div className={styles.fields}>
      {step.sourceOrigin && <span>{t('inspection.recorder.sourceOrigin', { origin: step.sourceOrigin })}</span>}
      {step.navigationOrigin && (
        <span>{t('inspection.recorder.navigationOrigin', { origin: step.navigationOrigin })}</span>
      )}
      <label>
        {t('inspection.operationTarget')}
        <Input
          value={step.target}
          disabled={disabled || locator?.kind === 'page'}
          maxLength={step.type === 'navigate' ? 2048 : 200}
          onChange={event => change(reviseRecordedTarget(step, event.target.value))}
        />
      </label>
      {'locator' in step && step.locator && (
        <RecordingLocatorFields
          locator={step.locator}
          disabled={disabled}
          change={value => change({ ...step, locator: value })}
        />
      )}
      <RecordingValueFields step={step} disabled={disabled} change={change} />
      <RecordingStepControlFields step={step} disabled={disabled} change={change} />
      {(step.type === 'tap' || step.type === 'key') && step.navigation !== undefined && (
        <label>
          {t('inspection.operationNavigation')}
          <Input
            value={step.navigation}
            disabled={disabled}
            maxLength={2048}
            onChange={event => change({ ...step, navigation: event.target.value })}
          />
        </label>
      )}
    </div>
  );
}

function RecordingValueFields({ step, disabled, change }: RecordingStepFieldProps) {
  const { t } = useTranslation();
  if (step.type !== 'input' && step.type !== 'select') return null;
  const allowed = ordinaryInputTarget(step.target);
  return (
    <>
      <label>
        {t(step.type === 'input' ? 'inspection.operationValue' : 'inspection.recorder.fields.selectValue')}
        <Input
          value={step.value}
          disabled={disabled || !allowed}
          maxLength={500}
          onChange={event => change({ ...step, value: event.target.value })}
        />
      </label>
      {!allowed && <small>{t('inspection.browser.recording.loginRequired')}</small>}
    </>
  );
}
