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
import { PlusOutlined } from '@ant-design/icons';
import { MetricFormulaRows } from './metric-formula-rows';
import { useTranslation } from 'react-i18next';
import {
  MetricAddRowButton,
  encodeMetricPlan,
  nextMetricReference,
  validateMetricPlan,
  type MetricPlan
} from '@/platform/perses';
import { MetricPlanIssues } from './metric-plan-issues';
import { MetricPlanQueryRows } from './metric-plan-query-rows';
import styles from './explore-metric-plan-editor.module.css';
import type { MetricPlanEditorProps } from './explore-metric-plan-editor-props';
export type { MetricPlanEditorProps } from './explore-metric-plan-editor-props';

export function ExploreMetricPlanEditor(props: MetricPlanEditorProps) {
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
  return (
    <>
      <MetricPlanEditor {...props} onChange={change} />
      {oversized && (
        <p role="alert" className={styles.issue}>
          {t('explore.metricComposition.tooLarge')}
        </p>
      )}
    </>
  );
}
function MetricPlanEditor(props: MetricPlanEditorProps) {
  const { plan, onChange } = props;
  const { t } = useTranslation();
  const nextRef = nextMetricReference(plan);
  const pristineEmpty =
    props.pristine && plan.queries.length === 1 && plan.queries[0]?.refId === 'a' && !plan.formulas.length;
  const issues = validateMetricPlan(plan).filter(issue => !(pristineEmpty && issue.reason === 'metric'));
  return (
    <div className={styles.editor}>
      <MetricPlanQueryRows {...props} issues={issues} />
      <MetricFormulaRows plan={plan} onChange={onChange} />
      <MetricPlanIssues issues={issues} />
      <div className={styles.actions} data-metric-authoring-footer>
        <MetricAddRowButton
          type="text"
          icon={<PlusOutlined aria-hidden />}
          kind="query"
          count={plan.queries.length}
          disabled={!nextRef}
          onClick={() => {
            if (!nextRef) return;
            onChange({ ...plan, queries: [...plan.queries, { refId: nextRef, metric: '' }] });
            props.onActiveRefChange(nextRef);
          }}
        />
        <MetricAddRowButton
          type="text"
          icon={<PlusOutlined aria-hidden />}
          kind="formula"
          count={plan.formulas.length}
          onClick={() => {
            const id = ['f1', 'f2', 'f3', 'f4'].find(
              candidate => !plan.formulas.some(formula => formula.id === candidate)
            );
            if (id)
              onChange({
                ...plan,
                formulas: [
                  ...plan.formulas,
                  {
                    id,
                    expression:
                      plan.queries.find(row => row.refId === props.activeRef)?.refId ?? plan.queries[0]?.refId ?? 'a'
                  }
                ]
              });
          }}
        />
        <details className={styles.syntaxHelp}>
          <summary>{t('explore.metricComposition.formulaHelp')}</summary>
          <p className={styles.hint}>{t('explore.metricComposition.formulaHint')}</p>
        </details>
      </div>
    </div>
  );
}
