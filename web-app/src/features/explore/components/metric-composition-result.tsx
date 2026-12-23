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

import { metricOutputLabels, MetricNumberSettings } from '@/platform/perses';
import { MetricChartSettings } from './metric-chart-settings';
import { Button, Checkbox, Flex } from 'antd';
import type { ReactNode } from 'react';
import { MetricViewTabs } from './metric-view-tabs';
import { useTranslation } from 'react-i18next';
import type { MetricView, MetricAxisDomain } from '@/platform/perses';
import type { MetricComposition } from '@/platform/perses';
import { explorePersesMessages } from './explore-perses-messages';
import styles from './explore-metric-plan-editor.module.css';
export function MetricCompositionControls({
  composition,
  view,
  onChange
}: {
  composition: MetricComposition;
  view: MetricView;
  onChange: (view: MetricView) => void;
}) {
  const { t } = useTranslation();
  const failures = explorePersesMessages(t).failures;
  const labels = metricOutputLabels(composition.plan);
  return (
    <div className={styles.actions}>
      {composition.sources.map(source => {
        const name = labels.get(source.refId) ?? source.refId;
        const ready = source.state === 'ready' && !source.failure;
        const status = t(`explore.metricComposition.states.${source.state}`);
        return (
          <Checkbox
            key={source.refId}
            aria-label={ready ? `${name} · ${status}` : undefined}
            checked={!view.hidden.includes(source.refId)}
            onChange={() => onChange(toggleOutput(view, source.refId))}
          >
            {ready && name === source.refId ? name.toUpperCase() : name}
            {!ready && <> · {source.failure ? failures[source.failure.messageKey] : status}</>}
          </Checkbox>
        );
      })}
      {composition.formulas.map(formula => (
        <Checkbox
          key={formula.id}
          checked={!view.hidden.includes(formula.id)}
          onChange={() => onChange(toggleOutput(view, formula.id))}
        >
          {labels.get(formula.id) ?? formula.id} · {formula.expression} ·{' '}
          {t(`explore.metricComposition.states.${formula.state}`)}
          {formula.reason && ` (${t(`explore.metricComposition.reasons.${formula.reason}`)})`}
        </Checkbox>
      ))}
    </div>
  );
}
function toggleOutput(view: MetricView, ref: string): MetricView {
  return {
    ...view,
    hidden: view.hidden.includes(ref) ? view.hidden.filter(item => item !== ref) : [...view.hidden, ref]
  };
}
export function MetricViewSelector({
  view,
  onChange,
  units,
  dataExtent,
  panelId,
  children
}: {
  children: ReactNode;
  panelId?: string | undefined;
  view: MetricView;
  onChange: (view: MetricView) => void;
  units?: readonly (string | undefined)[] | undefined;
  dataExtent?: MetricAxisDomain | undefined;
}) {
  return (
    <>
      <MetricViewTabs panelId={panelId} mode={view.mode} onChange={mode => onChange({ ...view, mode })} />
      <Flex wrap align="center" gap="var(--hb-toolbar-gap)">
        <MetricNumberSettings view={view} onChange={onChange} />
        <MetricChartSettings units={units} view={view} onChange={onChange} dataExtent={dataExtent} />
        {children}
      </Flex>
    </>
  );
}
export function MetricInvalidView({ onReset }: { onReset: () => void }) {
  const { t } = useTranslation();
  return (
    <div role="alert">
      {t('explore.metricComposition.invalidView')}{' '}
      <Button onClick={onReset}>{t('explore.metricComposition.resetView')}</Button>
    </div>
  );
}
