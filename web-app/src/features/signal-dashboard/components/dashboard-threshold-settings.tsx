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

import { Button, ColorPicker, InputNumber, Select } from 'antd';
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { useTranslation } from 'react-i18next';
import type { ThresholdOptions } from '@/platform/perses';
import type { PanelEditorProps } from '../model/signal-dashboard-view-model';
import styles from './dashboard-panel-settings.module.css';

export function DashboardThresholdSettings({ document, panelId, update, disabled }: PanelEditorProps) {
  const { t } = useTranslation();
  const plugin = document.spec.panels[panelId]!.spec.plugin;
  if (!(plugin.kind === 'GaugeChart' || plugin.kind === 'StatChart' || plugin.kind === 'TimeSeriesChart')) return null;
  const options = plugin.spec;
  const thresholds = options.thresholds ?? {};
  const format = plugin.kind === 'TimeSeriesChart' ? plugin.spec.yAxis?.format : plugin.spec.format;
  const change = (patch: Record<string, unknown>) => {
    const next = structuredClone(document);
    Object.assign(next.spec.panels[panelId]!.spec.plugin.spec, patch);
    update(next);
  };
  const setFormat = (patch: Record<string, unknown>) => {
    const nextFormat: Record<string, unknown> = { ...format, ...patch };
    if (nextFormat.decimalPlaces === undefined) delete nextFormat.decimalPlaces;
    change(
      plugin.kind === 'TimeSeriesChart'
        ? { yAxis: { ...plugin.spec.yAxis, format: nextFormat } }
        : { format: nextFormat }
    );
  };
  const setThresholds = (patch: ThresholdOptions) => change({ thresholds: { ...thresholds, ...patch } });
  return (
    <>
      {plugin.kind !== 'TimeSeriesChart' && (
        <label>
          {t('signalDashboard.calculation')}
          <Select
            aria-label={t('signalDashboard.calculation')}
            value={plugin.spec.calculation}
            disabled={disabled}
            onChange={calculation => change({ calculation })}
            options={['first', 'last', 'first-number', 'last-number', 'mean', 'sum', 'min', 'max'].map(value => ({
              value,
              label: t('signalDashboard.calculations.' + value)
            }))}
          />
        </label>
      )}
      <FormatFields disabled={disabled} format={format} setFormat={setFormat} />
      <ThresholdRules {...{ thresholds, disabled, setThresholds }} />
    </>
  );
}

function FormatFields({
  disabled,
  format,
  setFormat
}: {
  disabled: boolean;
  format: { unit?: string; decimalPlaces?: number } | undefined;
  setFormat: (patch: Record<string, unknown>) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className={styles.formatFields}>
      <label>
        {t('signalDashboard.displayUnit')}
        <Select
          disabled={disabled}
          aria-label={t('signalDashboard.displayUnit')}
          value={format?.unit ?? 'decimal'}
          onChange={unit => setFormat({ unit })}
          options={[
            'decimal',
            'percent',
            'percent-decimal',
            'milliseconds',
            'seconds',
            'minutes',
            'hours',
            'microseconds',
            'nanoseconds',
            'bytes',
            'decbytes',
            'bits'
          ].map(value => ({ value, label: t('signalDashboard.units.' + value, { defaultValue: value }) }))}
        />
      </label>
      <label>
        {t('signalDashboard.precision')}
        <InputNumber<number>
          disabled={disabled}
          min={0}
          max={20}
          aria-label={t('signalDashboard.precision')}
          precision={0}
          value={format && 'decimalPlaces' in format ? (format.decimalPlaces ?? null) : null}
          onChange={value => {
            setFormat({ decimalPlaces: value ?? undefined });
          }}
        />
      </label>
    </div>
  );
}

type RuleProps = { thresholds: ThresholdOptions; disabled: boolean; setThresholds: (value: ThresholdOptions) => void };
function ThresholdRules({ thresholds, disabled, setThresholds }: RuleProps) {
  const { t } = useTranslation();
  const steps = thresholds.steps ?? [];
  return (
    <fieldset className={styles.thresholds} disabled={disabled}>
      <legend>{t('signalDashboard.thresholds')}</legend>
      <div className={styles.rule}>
        <span>{t('signalDashboard.baseColor')}</span>
        <ColorPicker
          aria-label={t('signalDashboard.baseColor')}
          value={thresholds.defaultColor ?? null}
          disabled={disabled}
          onChangeComplete={color => setThresholds({ defaultColor: color.toHexString() })}
        />
      </div>
      <ThresholdRows {...{ steps, disabled, setThresholds }} />
      <Button
        size="small"
        type="text"
        icon={<PlusOutlined />}
        disabled={disabled}
        onClick={() =>
          setThresholds({
            steps: [...steps, { value: (steps.at(-1)?.value ?? -1) + 1, color: steps.length ? '#d4380d' : '#fa8c16' }]
          })
        }
      >
        {t('signalDashboard.addThreshold')}
      </Button>
    </fieldset>
  );
}
function ThresholdRows({
  steps,
  disabled,
  setThresholds
}: Omit<RuleProps, 'thresholds'> & { steps: NonNullable<ThresholdOptions['steps']> }) {
  const { t } = useTranslation();
  return steps.map((step, index) => (
    <div key={index} className={styles.rule}>
      <InputNumber<number>
        aria-label={t('signalDashboard.thresholdAt', { n: index + 1 })}
        value={step.value}
        disabled={disabled}
        onChange={value => {
          if (value !== null)
            setThresholds({ steps: steps.map((entry, i) => (i === index ? { ...entry, value } : entry)) });
        }}
      />
      <ColorPicker
        aria-label={t('signalDashboard.ruleColor', { n: index + 1 })}
        value={step.color ?? null}
        disabled={disabled}
        onChangeComplete={color =>
          setThresholds({
            steps: steps.map((entry, i) => (i === index ? { ...entry, color: color.toHexString() } : entry))
          })
        }
      />
      <Button
        type="text"
        aria-label={t('signalDashboard.removeThreshold', { n: index + 1 })}
        disabled={disabled}
        icon={<DeleteOutlined />}
        onClick={() => setThresholds({ steps: steps.filter((_, i) => i !== index) })}
      />
    </div>
  ));
}
