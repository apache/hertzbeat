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

import { Checkbox, Select } from 'antd';
import { useTranslation } from 'react-i18next';
import { metricDisplayScale, metricDisplayUnits } from './metric-display-unit';
import { metricLineStyles, metricLineWidths, metricPalettes, type MetricView } from './metric-view';

type Props = {
  view: MetricView;
  onChange: (view: MetricView) => void;
  disabled?: boolean;
  units?: readonly (string | undefined)[] | undefined;
};

function Choice<T extends string | number>({
  label,
  disabled,
  value,
  values,
  text,
  onChange,
  incompatible
}: {
  label: string;
  disabled: boolean;
  value: T;
  values: readonly T[];
  text: (value: T) => string;
  onChange: (value: T) => void;
  incompatible?: (value: T) => boolean;
}) {
  return (
    <label>
      <span>{label}</span>
      <Select<T>
        disabled={disabled}
        virtual={false}
        aria-label={label}
        value={value}
        onChange={onChange}
        options={values.map(item => ({ value: item, label: text(item), disabled: incompatible?.(item) ?? false }))}
      />
    </label>
  );
}

export function MetricGraphOptions({ view, onChange, units, disabled = false }: Props) {
  const { t } = useTranslation();
  if (view.mode !== 'chart' && view.mode !== 'split') return null;
  const chart = view.chart ?? {};
  const change = (patch: MetricView['chart']) => onChange({ ...view, chart: { ...chart, ...patch } });
  const text = (key: string) => t('explore.metricChart.' + key);
  return (
    <>
      <Choice
        label={text('style')}
        disabled={disabled}
        values={['line', 'bar'] as const}
        value={chart.display ?? 'line'}
        text={value => text(value)}
        onChange={display => change({ display })}
      />
      <Choice
        label={text('palette')}
        disabled={disabled}
        values={metricPalettes}
        value={chart.palette ?? 'classic'}
        text={value => text('palettes.' + value)}
        onChange={palette => change({ palette })}
      />
      {chart.display !== 'bar' && <LineOptions chart={chart} change={change} disabled={disabled} />}
      <Choice
        label={text('displayUnit')}
        disabled={disabled}
        values={metricDisplayUnits}
        value={chart.displayUnit ?? 'auto'}
        text={value => (value === 'source' || value === 'auto' ? text('unitModes.' + value) : value)}
        incompatible={value => units !== undefined && metricDisplayScale(units, value) === undefined}
        onChange={displayUnit => change({ displayUnit })}
      />
      <Checkbox
        checked={chart.legend ?? true}
        disabled={disabled}
        onChange={event => change({ legend: event.target.checked })}
      >
        {text('legend')}
      </Checkbox>
    </>
  );
}

function LineOptions({
  chart,
  change,
  disabled
}: {
  chart: NonNullable<MetricView['chart']>;
  change: (patch: MetricView['chart']) => void;
  disabled: boolean;
}) {
  const { t } = useTranslation();
  return (
    <>
      <Choice
        label={t('explore.metricChart.pattern')}
        disabled={disabled}
        values={metricLineStyles}
        value={chart.lineStyle ?? 'solid'}
        text={value => t('explore.metricChart.' + value)}
        onChange={lineStyle => change({ lineStyle })}
      />
      <Choice
        label={t('explore.metricChart.stroke')}
        disabled={disabled}
        values={metricLineWidths}
        value={chart.lineWidth ?? 2}
        text={value => t('explore.metricChart.stroke' + value)}
        onChange={lineWidth => change({ lineWidth })}
      />
    </>
  );
}
