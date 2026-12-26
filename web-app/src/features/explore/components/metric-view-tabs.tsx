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

import type { KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { MetricView } from '@/platform/perses';
import styles from './metric-view-tabs.module.css';

type Tab = 'chart' | 'split' | 'table' | 'number';
type Props = {
  mode: MetricView['mode'];
  scalar?: boolean;
  panelId?: string | undefined;
  onChange: (mode: Tab) => void;
};
const labels = {
  chart: 'exploreMetric.chart',
  table: 'exploreMetric.data',
  split: 'explore.metricComposition.views.split',
  number: 'explore.metricComposition.views.number'
};

export function MetricViewTabs({ mode, panelId, onChange, scalar = true }: Props) {
  const { t } = useTranslation();
  const tabs: Tab[] = scalar || mode === 'number' ? ['chart', 'table', 'number', 'split'] : ['chart', 'table', 'split'];
  const selected = mode;
  function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const next = {
      Home: 0,
      End: tabs.length - 1,
      ArrowLeft: (index + tabs.length - 1) % tabs.length,
      ArrowRight: (index + 1) % tabs.length
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    const tab = tabs[next]!;
    event.currentTarget.parentElement?.querySelector<HTMLButtonElement>(`[data-metric-view-tab="${tab}"]`)?.focus();
    if (tab !== selected) onChange(tab);
  }
  return (
    <div className={styles.tabs} role="tablist" aria-label={t('exploreMetric.resultDisplay')} data-hb-line-tabs="">
      {tabs.map((value, index) => (
        <button
          key={value}
          type="button"
          role="tab"
          data-metric-view-tab={value}
          id={panelId ? `${panelId}-${value}` : undefined}
          aria-controls={panelId}
          aria-selected={selected === value}
          tabIndex={selected === value ? 0 : -1}
          onClick={() => {
            if (value !== selected) onChange(value);
          }}
          onKeyDown={event => navigate(event, index)}
        >
          {t(labels[value])}
        </button>
      ))}
    </div>
  );
}
