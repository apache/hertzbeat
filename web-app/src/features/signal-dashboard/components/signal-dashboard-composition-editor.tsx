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

import { useState } from 'react';
import { Button, Input, Select } from 'antd';
import { useTranslation } from 'react-i18next';
import {
  MetricAddRowButton,
  MetricAliasField,
  encodeMetricPlan,
  nextMetricReference,
  validateMetricPlan,
  METRIC_TIME_SHIFT_OPTIONS,
  MetricRollupFields,
  updateMetricQueryRow,
  type MetricPlan,
  type MetricQueryRow
} from '@/platform/perses';
import { DashboardMetricFormulaRows } from './dashboard-metric-formula-rows';
import styles from './signal-dashboard.module.css';
import editorStyles from './signal-dashboard-composition-editor.module.css';
type Props = { plan: MetricPlan; onChange: (plan: MetricPlan) => void; disabled: boolean };
export function DashboardCompositionEditor(props: Props) {
  const [oversized, setOversized] = useState(false);
  const { t } = useTranslation();
  const change = (plan: MetricPlan) => {
    try {
      encodeMetricPlan(plan);
    } catch {
      setOversized(true);
      return;
    }
    setOversized(false);
    props.onChange(plan);
  };
  const nextRef = nextMetricReference(props.plan);
  return (
    <div className={styles.fields}>
      {props.plan.queries.map(row => (
        <Source key={row.refId} row={row} {...props} onChange={change} />
      ))}
      <DashboardMetricFormulaRows {...props} onChange={change} />
      <MetricAddRowButton
        kind="query"
        count={props.plan.queries.length}
        disabled={props.disabled || !nextRef}
        onClick={() => {
          if (nextRef) change({ ...props.plan, queries: [...props.plan.queries, { refId: nextRef, metric: '' }] });
        }}
      />
      <MetricAddRowButton
        kind="formula"
        count={props.plan.formulas.length}
        disabled={props.disabled}
        onClick={() => {
          const id = ['f1', 'f2', 'f3', 'f4'].find(id => !props.plan.formulas.some(item => item.id === id));
          if (id) change({ ...props.plan, formulas: [...props.plan.formulas, { id, expression: '' }] });
        }}
      />
      {validateMetricPlan(props.plan).map((issue, index) => (
        <p role="alert" key={index}>
          {issue.row}: {t(`explore.metricComposition.errors.${issue.reason}`, { reference: issue.reference })}
        </p>
      ))}
      {oversized && <p role="alert">{t('explore.metricComposition.tooLarge')}</p>}
    </div>
  );
}
const sourceFields = [
  { key: 'metric', label: 'signalDashboard.fields.name' },
  { key: 'metricFilter', label: 'exploreMetric.filter' },
  { key: 'groupBy', label: 'exploreMetric.groupBy' },
  { key: 'step', label: 'exploreMetric.step' }
] as const;

const aggregationFields = [
  { key: 'aggregation', values: ['sum', 'avg', 'min', 'max', 'count'], fallback: 'sum' },
  { key: 'temporalAggregation', values: ['raw', 'rate', 'increase', 'delta'], fallback: 'raw' }
] as const;

function Source({ row, plan, onChange, disabled }: Props & { row: MetricQueryRow }) {
  const { t } = useTranslation();
  const update = (patch: Partial<MetricQueryRow>) => onChange(updateMetricQueryRow(plan, row.refId, patch));
  return (
    <fieldset className={editorStyles.source} disabled={disabled}>
      <legend>{t('explore.metricComposition.metric', { ref: row.refId })}</legend>
      <div className={styles.fields}>
        <MetricAliasField
          reference={row.refId}
          value={row.alias}
          disabled={disabled}
          onChange={alias => update({ alias })}
        />
        {sourceFields.map(({ key, label }) => (
          <label key={key}>
            {t(label)}
            <Input
              disabled={disabled}
              aria-label={`${row.refId} ${t(label)}`}
              value={row[key] ?? ''}
              onChange={event => update({ [key]: event.target.value })}
            />
          </label>
        ))}
        {aggregationFields.map(({ key, values, fallback }) => (
          <label key={key}>
            {t(`exploreMetric.${key}`)}
            <Select
              disabled={disabled}
              aria-label={`${row.refId} ${t(`exploreMetric.${key}`)}`}
              value={row[key] || fallback}
              options={values.map(value => ({ value, label: value }))}
              onChange={value => update({ [key]: value })}
            />
          </label>
        ))}
        <label>
          {t('exploreMetric.timeShiftSeconds')}
          <Select
            disabled={disabled}
            aria-label={`${row.refId} ${t('exploreMetric.timeShiftSeconds')}`}
            value={row.timeShiftSeconds ?? 0}
            options={[...METRIC_TIME_SHIFT_OPTIONS]}
            onChange={value => update({ timeShiftSeconds: value || undefined })}
          />
        </label>
        <MetricRollupFields row={row} update={update} disabled={disabled} />
        <Button
          disabled={disabled || plan.queries.length === 1}
          onClick={() => onChange({ ...plan, queries: plan.queries.filter(item => item.refId !== row.refId) })}
        >
          {t('explore.metricComposition.removeQuery', { ref: row.refId })}
        </Button>
      </div>
    </fieldset>
  );
}
