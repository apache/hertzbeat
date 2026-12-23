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

import { Button, Input, type ButtonProps } from 'antd';
import { useTranslation } from 'react-i18next';
import { METRIC_ALIAS_LIMIT, METRIC_PLAN_ROW_LIMIT } from './metric-plan';

type AddProps = Pick<ButtonProps, 'disabled' | 'icon' | 'onClick' | 'type'> & {
  kind: 'query' | 'formula';
  count: number;
};

export function MetricAddRowButton({ kind, count, disabled, ...props }: AddProps) {
  const { t } = useTranslation();
  const label = t(kind === 'query' ? 'explore.metricComposition.addQuery' : 'explore.metricComposition.addFormula');
  return (
    <Button
      {...props}
      disabled={disabled || count >= METRIC_PLAN_ROW_LIMIT}
      aria-label={label}
      aria-description={t('explore.metricComposition.rowCapacity', { used: count, limit: METRIC_PLAN_ROW_LIMIT })}
    >
      {label}
      {count >= METRIC_PLAN_ROW_LIMIT - 1 && ` (${count}/${METRIC_PLAN_ROW_LIMIT})`}
    </Button>
  );
}

type AliasProps = {
  reference: string;
  value: string | undefined;
  onChange: (value: string | undefined) => void;
  disabled?: boolean;
  compact?: boolean;
  className?: string | undefined;
};

export function MetricAliasField({ reference, value, onChange, disabled, compact, className }: AliasProps) {
  const { t } = useTranslation();
  const label = t('explore.metricComposition.legendAlias');
  const input = (
    <Input
      className={className}
      {...(disabled !== undefined && { disabled })}
      maxLength={METRIC_ALIAS_LIMIT}
      aria-label={t('explore.metricComposition.aliasFor', { ref: reference })}
      placeholder={compact ? label : undefined}
      value={value ?? ''}
      onChange={event => onChange(event.target.value || undefined)}
    />
  );
  return compact ? (
    input
  ) : (
    <label>
      <span>{label}</span>
      {input}
    </label>
  );
}
