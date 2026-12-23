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

import { Typography } from 'antd';
import type { TFunction } from 'i18next';
import type { useExplorePageController } from '../controller/use-explore-page-controller';
import type { useMetricPlanEditor } from '../controller/use-metric-plan-editor';
import { useMetricInventory } from '../controller/use-metric-inventory';
import { ExploreMetricCatalog } from '../components/explore-metric-catalog';
import { metricPlanFromQuery, updateMetricQueryRow } from '@/platform/perses';
import type { draftFromQuery } from '../model/explore-submission-model';
import { lazy, Suspense } from 'react';
import { metricCatalogScope, type MetricCatalogSelection } from '../model/explore-metric-inventory';

const MetricInventory = lazy(async () => {
  const { MetricInventory } = await import('./metric-inventory');
  return { default: MetricInventory };
});

export function QuickGraphCatalog(props: Omit<Parameters<typeof WorkspaceMetricCatalog>[0], 'inventory'>) {
  const inventory = useMetricInventory(props.controller.query, { draft: props.controller.submission.draft });
  return <WorkspaceMetricCatalog {...props} inventory={inventory} />;
}

export function WorkspaceMetricCatalog({
  controller,
  metricEditor,
  inventory,
  t
}: {
  controller: Pick<ReturnType<typeof useExplorePageController>, 'query' | 'submission'>;
  metricEditor: ReturnType<typeof useMetricPlanEditor>;
  inventory: ReturnType<typeof useMetricInventory>;
  t: TFunction;
}) {
  const editor = metricEditor && !metricEditor.invalid ? metricEditor : undefined;
  const active = editor?.plan.queries.find(row => row.refId === editor.activeRef);
  const issue = editor?.catalogRejected && (
    <Typography.Text role="alert" type="danger">
      {t('explore.metricComposition.tooLarge')}
    </Typography.Text>
  );
  const select: MetricCatalogSelection = (name, metadata) =>
    editor ? editor.select(name, metadata) : controller.submission.updateField({ field: 'query', value: name });
  return (
    <ExploreMetricCatalog
      model={inventory}
      draftMetric={active?.metric ?? controller.submission.draft.query}
      labelKeys={editor?.labelKeys}
      groupBy={active?.groupBy}
      onGroupBy={label => {
        if (!editor || !active) return;
        const groupBy = active.groupBy === label ? undefined : label;
        editor.onChange(updateMetricQueryRow(editor.plan, active.refId, { groupBy }));
      }}
      committedMetric={committedMetricName(controller.query, metricEditor)}
      select={select}
      tools={
        <Suspense fallback={null}>
          <MetricInventory
            query={metricCatalogScope(controller.query, controller.submission.draft)}
            select={select}
            issue={issue}
          />
          {issue}
        </Suspense>
      }
      t={t}
    />
  );
}

function committedMetricName(
  query: Parameters<typeof draftFromQuery>[0],
  editor: ReturnType<typeof useMetricPlanEditor>
) {
  if (query.signal !== 'metrics') return undefined;
  try {
    return metricPlanFromQuery(query).queries.find(
      row => row.refId === (editor && !editor.invalid ? editor.activeRef : 'a')
    )?.metric;
  } catch {
    return undefined;
  }
}
