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

import { Form, InputNumber, Select } from 'antd';
import { useTranslation } from 'react-i18next';
import type { SliceDraft } from '../model/service-objective-draft';
import { ObjectiveMetricFields } from './service-objective-metric-fields';
import styles from './service-context.module.css';

const rollups = ['AVG', 'MIN', 'MAX', 'SUM'] as const;
const comparisons = [
  { value: 'LT', label: '<' },
  { value: 'LTE', label: '≤' },
  { value: 'GT', label: '>' },
  { value: 'GTE', label: '≥' }
] as const;

export function TimeSliceFields({ slice, change }: { slice: SliceDraft; change: (value: SliceDraft) => void }) {
  const { t } = useTranslation();
  return (
    <>
      <ObjectiveMetricFields kind="slice" draft={slice.metric} change={metric => change({ ...slice, metric })} />
      <div className={styles.metricCounters}>
        <SliceRollup kind="within" value={slice.within} change={within => change({ ...slice, within })} />
        <SliceRollup kind="across" value={slice.across} change={across => change({ ...slice, across })} />
      </div>
      <SliceCondition slice={slice} change={change} />
      <Form.Item label={t('serviceMap.context.sliceLength')} htmlFor="service-slo-slice-length">
        <Select<SliceDraft['periodMinutes']>
          id="service-slo-slice-length"
          value={slice.periodMinutes}
          onChange={periodMinutes => change({ ...slice, periodMinutes })}
          options={([1, 5] as const).map(value => ({
            value,
            label: t('serviceMap.context.sliceMinutes', { count: value })
          }))}
        />
      </Form.Item>
    </>
  );
}

function SliceRollup({
  kind,
  value,
  change
}: {
  kind: 'within' | 'across';
  value: SliceDraft['within'];
  change: (value: SliceDraft['within']) => void;
}) {
  const { t } = useTranslation();
  const id = 'service-slo-slice-' + kind;
  return (
    <Form.Item label={t('serviceMap.context.sliceRollup.' + kind)} htmlFor={id}>
      <Select<SliceDraft['within']>
        id={id}
        value={value}
        onChange={change}
        popupMatchSelectWidth={false}
        classNames={{ popup: { root: styles.componentMenu ?? '' } }}
        options={rollups.map(option => ({ value: option, label: t('serviceMap.context.sliceRollup.' + option) }))}
      />
    </Form.Item>
  );
}

function SliceCondition({ slice, change }: { slice: SliceDraft; change: (value: SliceDraft) => void }) {
  const { t } = useTranslation();
  return (
    <div className={styles.metricCounters}>
      <Form.Item label={t('serviceMap.context.sliceComparator')} htmlFor="service-slo-slice-comparison">
        <Select<SliceDraft['comparator']>
          id="service-slo-slice-comparison"
          value={slice.comparator}
          onChange={comparator => change({ ...slice, comparator })}
          options={[...comparisons]}
        />
      </Form.Item>
      <Form.Item label={t('serviceMap.context.sliceThreshold')} htmlFor="service-slo-slice-threshold" required>
        <InputNumber<number>
          id="service-slo-slice-threshold"
          value={slice.threshold}
          onChange={threshold => change({ ...slice, threshold })}
        />
      </Form.Item>
    </div>
  );
}
