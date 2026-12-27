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

import { Select } from 'antd';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { metricSplitDimensions } from './metric-split';
import { metricViewSchema, type MetricView } from './metric-view';
import styles from './metric-split-label-field.module.css';

export function MetricSplitLabelField({
  view,
  available,
  disabled,
  onChange
}: {
  view: MetricView;
  available?: string[];
  disabled?: boolean;
  onChange: (splitBy: MetricView['splitBy']) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [invalid, setInvalid] = useState(false);
  const selected = view.mode === 'split' ? metricSplitDimensions(view.splitBy) : [];
  const options = [...new Set([...selected, ...(available ?? [])])].map(label => ({ value: label, label }));
  function choose(labels: string[]) {
    const splitBy = labels.length > 1 ? labels : labels[0];
    const valid = metricViewSchema.safeParse({ ...view, splitBy }).success;
    setInvalid(!valid);
    if (valid) onChange(splitBy);
  }
  return (
    <div className={styles.field}>
      <label htmlFor={id}>{t('explore.metricComposition.splitBy')}</label>
      <Select
        id={id}
        mode={available ? 'multiple' : 'tags'}
        size="small"
        allowClear
        maxTagCount="responsive"
        placeholder={t('explore.metricChart.noSplit')}
        disabled={disabled ?? false}
        aria-describedby={invalid ? id + '-error' : undefined}
        aria-invalid={invalid || undefined}
        value={selected}
        options={options}
        onChange={choose}
      />
      {invalid && (
        <span id={id + '-error'} role="alert">
          {t('explore.metricComposition.splitLabelLimit')}
        </span>
      )}
    </div>
  );
}
