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
import { Input, Select } from 'antd';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import {
  assertionModes,
  assertionTargetError,
  MAX_ASSERTION_TARGET_LENGTH,
  validRequestStatus,
  type AssertionMode
} from '../model/browser-assertion';
import { NodeField } from '../flowgram/node-field';
import { safeText, stopCanvasEvent } from '../flowgram/node-field-values';

export function AssertionModeField({
  mode,
  onChange,
  ...inputProps
}: {
  mode: AssertionMode | undefined;
  disabled?: boolean;
  onChange: (mode: AssertionMode) => void;
}) {
  const { t } = useTranslation();
  const label = t('inspection.assertionMode.label');
  return (
    <NodeField label={label} required>
      <Select<AssertionMode>
        aria-label={label}
        {...inputProps}
        aria-required
        aria-invalid={!mode}
        value={mode ?? null}
        placeholder={t('inspection.execution.error.INVALID_ASSERTION_MODE')}
        status={mode ? '' : 'error'}
        options={assertionModes.map(value => ({ value, label: t(`inspection.assertionMode.${value}`) }))}
        onMouseDown={stopCanvasEvent}
        onClick={stopCanvasEvent}
        onChange={onChange}
      />
    </NodeField>
  );
}

type TargetFieldsProps = {
  mode: AssertionMode;
  target: unknown;
  status: unknown;
  disabled?: boolean;
  onTarget: (value: string) => void;
  onStatus: (value: string) => void;
};
export function AssertionTargetFields({ mode, target, status, onTarget, onStatus, ...inputProps }: TargetFieldsProps) {
  const { t } = useTranslation();
  const label = t(mode === 'assert' ? 'inspection.assertion' : `inspection.assertionTarget.${mode}`);
  const Target = mode === 'assert' ? Input.TextArea : Input;
  const targetError = assertionTargetError(mode, target);
  const statusError = !validRequestStatus(status);
  const statusLabel = t('inspection.assertionTarget.httpStatus');
  const fieldId = useId();
  const showTargetError = Boolean(targetError && target);
  return (
    <>
      <NodeField label={label} required>
        <Target
          data-tour-anchor="manual"
          {...inputProps}
          aria-label={label}
          required
          aria-invalid={Boolean(targetError)}
          aria-describedby={showTargetError ? fieldId + '-target' : undefined}
          status={targetError ? 'error' : ''}
          value={safeText(target)}
          maxLength={MAX_ASSERTION_TARGET_LENGTH}
          onMouseDown={stopCanvasEvent}
          onChange={event => onTarget(event.target.value)}
        />
        {showTargetError && <span id={fieldId + '-target'}>{t(`inspection.execution.error.${targetError}`)}</span>}
      </NodeField>
      {mode === 'assertRequest' && (
        <NodeField label={statusLabel}>
          <Input
            {...inputProps}
            aria-label={statusLabel}
            aria-invalid={statusError}
            aria-describedby={statusError ? fieldId + '-status' : undefined}
            status={statusError ? 'error' : ''}
            value={safeText(status)}
            placeholder={t('inspection.assertionTarget.anySuccess')}
            inputMode="numeric"
            onMouseDown={stopCanvasEvent}
            onChange={event => onStatus(event.target.value)}
          />
          {statusError && (
            <span id={fieldId + '-status'}>{t('inspection.execution.error.INVALID_ASSERTION_STATUS')}</span>
          )}
        </NodeField>
      )}
    </>
  );
}
