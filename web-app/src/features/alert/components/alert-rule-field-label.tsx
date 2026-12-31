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

import { QuestionCircleOutlined } from '@ant-design/icons';
import { Tooltip } from 'antd';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import alignmentStyles from '@/shared/horizontal-field/horizontal-field-alignment.module.css';

import styles from '../shared/alert-rule-editor.module.css';

type AlertRuleFieldLabelProps = {
  className?: string | undefined;
  label: string;
  required?: boolean | undefined;
  help?: string | undefined;
  colon?: boolean | undefined;
};

/** Mirrors the source horizontal-form label, including help and colon semantics. */
export function AlertRuleFieldLabel({
  className,
  label,
  required = false,
  help,
  colon = true
}: AlertRuleFieldLabelProps) {
  return (
    <span className={`${className ?? ''} ${alignmentStyles.label}`.trim()} data-alert-rule-label>
      {required && (
        <span className={styles.requiredMark} aria-hidden="true">
          *
        </span>
      )}
      <span>{label}</span>
      {help && (
        <Tooltip title={help}>
          <QuestionCircleOutlined aria-label={help} className={styles.fieldHelpIcon} />
        </Tooltip>
      )}
      {colon && label && <span aria-hidden="true">:</span>}
    </span>
  );
}

export function AlertRuleFieldRow(props: {
  label: string;
  help?: string;
  required?: boolean;
  invalid?: boolean;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div className={styles.fieldRow} data-invalid={props.invalid || undefined}>
      <AlertRuleFieldLabel
        className={styles.fieldLabel}
        colon={Boolean(props.label)}
        help={props.help}
        label={props.label}
        required={props.required}
      />
      <div className={`${styles.fieldControl} ${alignmentStyles.control}`}>
        {props.children}
        {props.invalid && <span className={styles.fieldError}>{t('alertRules.required')}</span>}
      </div>
    </div>
  );
}
