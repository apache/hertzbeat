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

import { useEffect, useRef } from 'react';
import { use as registerCharts, init } from 'echarts/core';
import { PieChart, TreemapChart } from 'echarts/charts';
import { TooltipComponent } from 'echarts/components';
import { SVGRenderer } from 'echarts/renderers';
import type { TFunction } from 'i18next';
import { useRuntimeTheme } from '@/core/runtime-theme-context';
import type { GroupActions } from './log-grouping-display';
import { logFrequencyPercent, type FrequencyNode, type frequencyTree } from './log-frequency-tree';
import styles from './log-frequency.module.css';

registerCharts([PieChart, TreemapChart, TooltipComponent, SVGRenderer]);
type Props = GroupActions & {
  mode: 'pie' | 'treemap';
  tree: ReturnType<typeof frequencyTree>;
  total: number;
  t: TFunction;
};
type Datum = {
  id: string;
  value: number;
  name: string;
  description: string;
  children?: Datum[];
  itemStyle?: { color: string };
};
function datum(node: FrequencyNode, total: number, neutral: string, t: TFunction, pie: boolean): Datum {
  return {
    id: node.id,
    value: node.count,
    name: pie ? node.path : node.name,
    description:
      node.path +
      '\n' +
      t('explore.logAnalysis.frequency', {
        count: node.count,
        total,
        percent: logFrequencyPercent.format(node.count / total)
      }),
    ...(!node.group && { itemStyle: { color: neutral } }),
    ...(!pie &&
      node.children.length > 0 && { children: node.children.map(child => datum(child, total, neutral, t, false)) })
  };
}
export function LogFrequencyChart({ mode, tree, total, t, onGroup, canOpenGroup }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const { theme } = useRuntimeTheme();
  useEffect(() => {
    const element = host.current;
    if (!element || !total) return;
    const tokens = getComputedStyle(element);
    const neutral =
      tokens.getPropertyValue('--hb-text-muted').trim() || tokens.getPropertyValue('--hb-text-secondary').trim();
    const pie = mode === 'pie';
    const data = (pie ? tree.leaves : tree.roots).map(node => datum(node, total, neutral, t, pie));
    const chart = init(element, theme === 'dark' ? 'dark' : undefined, { renderer: 'svg' });
    chart.setOption(chartOptions(pie, data, tokens));
    chart.on('click', event => {
      const group = tree.byId.get((event.data as Datum | undefined)?.id ?? '')?.group;
      if (group && canOpenGroup?.(group)) onGroup?.(group);
    });
    const observer = new ResizeObserver(() => chart.resize());
    observer.observe(element);
    return () => {
      observer.disconnect();
      chart.dispose();
    };
  }, [mode, tree, total, theme, t, onGroup, canOpenGroup]);
  // Pie labels occupy two columns around the circle. Give dense slices a full text line per row.
  const minHeight = mode === 'pie' ? Math.min(340, Math.ceil(tree.leaves.length / 2) * 14) : undefined;
  return (
    <div
      ref={host}
      className={styles.chart}
      style={{ minHeight }}
      role="img"
      aria-label={t(`explore.logAnalysis.${mode}`)}
    />
  );
}

function chartOptions(pie: boolean, data: Datum[], tokens: CSSStyleDeclaration) {
  return {
    animation: false,
    backgroundColor: 'transparent',
    tooltip: {
      trigger: 'item',
      renderMode: 'richText',
      confine: true,
      formatter: (p: { data: Datum }) => p.data.description
    },
    series: [
      pie
        ? {
            type: 'pie',
            radius: ['0%', '78%'],
            data,
            minShowLabelAngle: 8,
            avoidLabelOverlap: true,
            label: { color: tokens.getPropertyValue('--hb-text-primary').trim(), overflow: 'truncate' },
            labelLayout: { hideOverlap: true }
          }
        : {
            type: 'treemap',
            data,
            top: 4,
            left: 0,
            right: 0,
            bottom: 4,
            roam: false,
            nodeClick: false,
            visibleMin: 0,
            sort: false,
            breadcrumb: { show: false },
            upperLabel: { show: true, height: 19 },
            itemStyle: { borderWidth: 1, gapWidth: 1 },
            label: { overflow: 'truncate' }
          }
    ]
  };
}
