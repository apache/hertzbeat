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

import { Button, Input } from 'antd';
import { useTranslation } from 'react-i18next';
import { MetricAliasField, type MetricPlan } from '@/platform/perses';
import styles from './signal-dashboard.module.css';

type Props = { plan: MetricPlan; onChange: (plan: MetricPlan) => void; disabled: boolean };

export function DashboardMetricFormulaRows({ plan, onChange, disabled }: Props) {
  const { t } = useTranslation();
  function update(id: string, patch: Partial<Omit<MetricPlan['formulas'][number], 'id'>>) {
    onChange({ ...plan, formulas: plan.formulas.map(row => (row.id === id ? { ...row, ...patch } : row)) });
  }
  return (
    <>
      {plan.formulas.map(formula => (
        <div className={styles.fields} key={formula.id}>
          <label>
            {t('explore.metricComposition.formula', { ref: formula.id })}
            <Input
              disabled={disabled}
              aria-label={t('explore.metricComposition.formula', { ref: formula.id })}
              maxLength={256}
              value={formula.expression}
              onChange={event => update(formula.id, { expression: event.target.value })}
            />
          </label>
          <MetricAliasField
            reference={formula.id}
            value={formula.alias}
            disabled={disabled}
            onChange={alias => update(formula.id, { alias })}
          />
          <Button
            disabled={disabled}
            onClick={() => onChange({ ...plan, formulas: plan.formulas.filter(row => row.id !== formula.id) })}
          >
            {t('explore.metricComposition.removeFormula', { ref: formula.id })}
          </Button>
        </div>
      ))}
    </>
  );
}
