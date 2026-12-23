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
import { useTranslation } from 'react-i18next';
import { METRIC_ROLLUP_INTERVALS, type MetricQueryRow } from './metric-plan';

type RollupProps = {
  row: MetricQueryRow;
  disabled?: boolean;
  update: (patch: Partial<MetricQueryRow>) => void;
};
export function MetricRollupFields({ row, disabled = false, update }: RollupProps) {
  const { t } = useTranslation();
  const outerIntervals = METRIC_ROLLUP_INTERVALS.filter(value => value > (row.rollup?.intervalSeconds ?? 0));
  return (
    <>
      <label>
        <span>{t('exploreMetric.rollup')}</span>
        <Select<NonNullable<MetricQueryRow['rollup']>['aggregation'] | 'none'>
          disabled={disabled}
          aria-label={`${row.refId} ${t('exploreMetric.rollup')}`}
          value={row.rollup?.aggregation ?? 'none'}
          options={[
            { value: 'none', label: t('exploreMetric.rollupOff') },
            ...(['avg', 'sum', 'min', 'max', 'count'] as const).map(value => ({ value, label: value }))
          ]}
          onChange={value => {
            const rollup =
              value === 'none'
                ? undefined
                : { aggregation: value, intervalSeconds: row.rollup?.intervalSeconds ?? 300 };
            update({
              rollup,
              nestedRollup: rollup ? row.nestedRollup : undefined,
              ...(rollup ? { step: String(row.nestedRollup?.intervalSeconds ?? rollup.intervalSeconds) } : {})
            });
          }}
        />
      </label>
      {row.rollup && (
        <label>
          <span>{t('exploreMetric.rollupWindow')}</span>
          <Select
            disabled={disabled}
            aria-label={`${row.refId} ${t('exploreMetric.rollupWindow')}`}
            value={row.rollup.intervalSeconds}
            options={METRIC_ROLLUP_INTERVALS.map(value => ({ value, label: `${value} s` }))}
            onChange={intervalSeconds => {
              const nestedRollup =
                row.nestedRollup && row.nestedRollup.intervalSeconds > intervalSeconds ? row.nestedRollup : undefined;
              update({
                rollup: { ...row.rollup!, intervalSeconds },
                nestedRollup,
                step: String(nestedRollup?.intervalSeconds ?? intervalSeconds)
              });
            }}
          />
        </label>
      )}
      {row.rollup && (
        <MetricNestedRollupFields row={row} disabled={disabled} update={update} outerIntervals={outerIntervals} />
      )}
    </>
  );
}

function MetricNestedRollupFields({
  row,
  disabled = false,
  update,
  outerIntervals
}: RollupProps & { outerIntervals: number[] }) {
  const { t } = useTranslation();
  return (
    <>
      <label>
        <span>{t('exploreMetric.nestedRollup')}</span>
        <Select<NonNullable<MetricQueryRow['nestedRollup']>['aggregation'] | 'none'>
          aria-label={`${row.refId} ${t('exploreMetric.nestedRollup')}`}
          disabled={disabled || !outerIntervals.length}
          value={row.nestedRollup?.aggregation ?? 'none'}
          options={[
            { value: 'none', label: t('exploreMetric.rollupOff') },
            ...(['avg', 'sum', 'min', 'max', 'count'] as const).map(value => ({ value, label: value }))
          ]}
          onChange={value => {
            const nestedRollup =
              value === 'none' || !outerIntervals[0]
                ? undefined
                : { aggregation: value, intervalSeconds: row.nestedRollup?.intervalSeconds ?? outerIntervals[0] };
            update({ nestedRollup, step: String(nestedRollup?.intervalSeconds ?? row.rollup!.intervalSeconds) });
          }}
        />
      </label>
      {row.nestedRollup && (
        <label>
          <span>{t('exploreMetric.nestedRollupWindow')}</span>
          <Select
            disabled={disabled}
            aria-label={`${row.refId} ${t('exploreMetric.nestedRollupWindow')}`}
            value={row.nestedRollup.intervalSeconds}
            options={outerIntervals.map(value => ({ value, label: `${value} s` }))}
            onChange={intervalSeconds =>
              update({ nestedRollup: { ...row.nestedRollup!, intervalSeconds }, step: String(intervalSeconds) })
            }
          />
        </label>
      )}
    </>
  );
}
