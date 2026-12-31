/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { Form, Input, InputNumber, Modal, Select } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { buildAlertRuleNewPath } from '@/shared/navigation/app-paths';
import type { MetricAlertDraft } from '@/shared/navigation/metric-alert-draft';
import {
  graphAlertComparisons,
  graphThresholdExpression,
  type GraphAlertReducer,
  type GraphAlertOutput
} from '../model/metric-graph-alert';
import { isWindowPercentile, maximumDistributionWindowMinutes } from '../model/metric-graph-distribution';
import { graphReducerSelection } from '../model/metric-graph-threshold-expression';
import styles from './metric-graph-alert-dialog.module.css';
import { maximumThresholdSeconds } from '../model/metric-graph-threshold-window';

type Props = {
  outputs: GraphAlertOutput[];
  returnTo: string;
  close: () => void;
  leaveGraph?: (() => void) | undefined;
};

function initialOutput(outputs: GraphAlertOutput[]) {
  return (
    outputs.find(o => (o.expression || o.windowRead) && o.id.startsWith('f')) ??
    outputs.find(o => o.expression || o.windowRead) ??
    outputs[0]
  );
}

function evaluationMinutes(output?: GraphAlertOutput) {
  return Math.max(5, Math.ceil((output?.step ?? 60) / 60));
}

function useGraphThreshold(outputs: GraphAlertOutput[]) {
  const preferred = initialOutput(outputs);
  const [id, setId] = useState(preferred?.id);
  const output = outputs.find(o => o.id === id);
  const [overrides, setOverrides] = useState<Record<string, GraphAlertReducer>>({});
  const { choices, reducer } = graphReducerSelection(output, output && overrides[output.id]);
  const setReducer = (value: GraphAlertReducer) => {
    if (output) setOverrides(current => ({ ...current, [output.id]: value }));
  };
  const pooled = isWindowPercentile(reducer);
  const unit = pooled ? output?.distribution?.unit : output?.unit;
  const [minutes, setMinutes] = useState<number | null>(evaluationMinutes(preferred));
  const [comparator, setComparator] = useState<(typeof graphAlertComparisons)[number]>('>');
  const [threshold, setThreshold] = useState<number | null>(null);
  const seconds = minutes !== null && Number.isInteger(minutes) ? minutes * 60 : 0;
  const expression = output && graphThresholdExpression(output, reducer, seconds, comparator, threshold);
  return {
    id,
    setId,
    unit,
    choices,
    pooled,
    output,
    reducer,
    setReducer,
    minutes,
    setMinutes,
    comparator,
    setComparator,
    threshold,
    setThreshold,
    expression
  };
}

export function MetricGraphAlertDialog({ outputs, returnTo, close, leaveGraph }: Props) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const form = useGraphThreshold(outputs);
  const { output, expression } = form;
  const outputName = (item: GraphAlertOutput) =>
    item.histogramCount ? `${item.name} · ${t('explore.samples')}` : item.name;
  const continueToRule = () => {
    if (!expression || !output?.provider) return;
    const metricAlert: MetricAlertDraft = {
      name: (form.pooled ? output.name : outputName(output)).slice(0, 100),
      expression,
      unit: form.unit,
      provider: output.provider,
      source: output.source,
      ...((output.windowRead || form.pooled) && { datasource: 'metric_window' as const }),
      returnTo
    };
    close();
    leaveGraph?.();
    void navigate(buildAlertRuleNewPath('periodic'), { state: { metricAlert } });
  };
  return (
    <Modal
      open
      width={520}
      title={t('explore.metricAlert.create')}
      onCancel={close}
      okText={t('explore.metricAlert.continue')}
      okButtonProps={{ disabled: !expression }}
      onOk={continueToRule}
      destroyOnHidden
    >
      <Form layout="vertical" component="div">
        <Form.Item label={t('explore.metricAlert.output')} htmlFor="metric-alert-output">
          <Select
            id="metric-alert-output"
            value={form.id}
            onChange={form.setId}
            classNames={{ popup: { root: styles.outputMenu ?? '' } }}
            options={outputs.map(o => ({ value: o.id, label: `${o.id.toUpperCase()} · ${outputName(o)}` }))}
          />
        </Form.Item>
        {output && form.choices.length > 0 ? (
          <MetricThresholdFields form={form} output={output} />
        ) : (
          <p role="status">{t('explore.metricAlert.unavailable')}</p>
        )}
        {form.choices.length > 0 && form.threshold !== null && !expression && (
          <p role="status">{t('explore.metricAlert.invalid')}</p>
        )}
      </Form>
    </Modal>
  );
}

type ThresholdFieldsProps = { form: ReturnType<typeof useGraphThreshold>; output: GraphAlertOutput };

function MetricThresholdFields({ form, output }: ThresholdFieldsProps) {
  const { t } = useTranslation();
  const { minutes, setMinutes, comparator, setComparator, threshold, setThreshold } = form;
  const minimum = form.pooled ? 1 : Math.max(1, Math.ceil(output.step / 60));
  const maximum = form.pooled ? maximumDistributionWindowMinutes : Math.floor(maximumThresholdSeconds(output) / 60);
  return (
    <div className={styles.fields}>
      <MetricTimeAggregation form={form} output={output} />
      <Form.Item label={t('explore.metricAlert.minutes')} htmlFor="metric-alert-window" extra={`${minimum}–${maximum}`}>
        <Input
          id="metric-alert-window"
          type="number"
          min={minimum}
          max={maximum}
          step={1}
          value={minutes ?? ''}
          onChange={event =>
            setMinutes(Number.isFinite(event.target.valueAsNumber) ? event.target.valueAsNumber : null)
          }
        />
      </Form.Item>
      <Form.Item label={t('explore.metricAlert.compare')} htmlFor="metric-alert-comparison">
        <Select
          id="metric-alert-comparison"
          value={comparator}
          onChange={setComparator}
          options={graphAlertComparisons.map(value => ({ value, label: value }))}
        />
      </Form.Item>
      <Form.Item
        label={t('explore.metricAlert.threshold', { unit: form.unit ?? t('explore.metricAlert.unknownUnit') })}
        htmlFor="metric-alert-threshold"
      >
        <InputNumber id="metric-alert-threshold" value={threshold} onChange={setThreshold} />
      </Form.Item>
    </div>
  );
}

function MetricTimeAggregation({ form, output }: ThresholdFieldsProps) {
  const { t } = useTranslation();
  const { reducer, setReducer } = form;
  return (
    <Form.Item label={t('explore.metricAlert.reduce')} htmlFor="metric-alert-reducer">
      <Select
        id="metric-alert-reducer"
        value={reducer}
        onChange={setReducer}
        disabled={Boolean(output.windowRead?.countRatioDenominator)}
        options={
          output.windowRead?.countRatioDenominator
            ? [{ value: 'sum', label: t('explore.metricAlert.ratioOfSums') }]
            : form.choices.map(value => ({
                value,
                label: isWindowPercentile(value)
                  ? t('explore.metricAlert.pooledPercentile', { percentile: value.toUpperCase() })
                  : t(`explore.metricAlert.reducers.${value}`)
              }))
        }
      />
    </Form.Item>
  );
}
