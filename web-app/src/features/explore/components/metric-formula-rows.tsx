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

import { useMemo, useRef, useState } from 'react';
import { DeleteOutlined } from '@ant-design/icons';
import { Button, Dropdown, Input, type InputRef } from 'antd';
import { useTranslation } from 'react-i18next';
import { metricFormulaOptions } from '../model/metric-formula-functions';
import { MetricAliasField, type MetricPlan } from '@/platform/perses';
import type { MetricPlanEditorProps } from './explore-metric-plan-editor-props';
import styles from './metric-formula-rows.module.css';

export function MetricFormulaRows({ plan, onChange }: Pick<MetricPlanEditorProps, 'plan' | 'onChange'>) {
  return (
    <>
      {plan.formulas.map(formula => (
        <MetricFormulaRow
          key={formula.id}
          formula={formula}
          source={plan.queries[0]?.refId ?? 'a'}
          onChange={patch =>
            onChange({
              ...plan,
              formulas: plan.formulas.map(item => (item.id === formula.id ? { ...item, ...patch } : item))
            })
          }
          onRemove={() => onChange({ ...plan, formulas: plan.formulas.filter(item => item.id !== formula.id) })}
        />
      ))}
    </>
  );
}

function MetricFormulaRow({
  formula,
  source,
  onChange,
  onRemove
}: {
  formula: MetricPlan['formulas'][number];
  source: string;
  onChange: (patch: Partial<Omit<MetricPlan['formulas'][number], 'id'>>) => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const input = useRef<InputRef>(null);
  return (
    <div className={styles.formula}>
      <span className={styles.reference}>{formula.id}</span>
      <Input
        ref={input}
        data-metric-plan-ref={formula.id}
        aria-label={t('explore.metricComposition.formula', { ref: formula.id })}
        maxLength={256}
        value={formula.expression}
        placeholder="a / b * 100"
        onChange={event => onChange({ expression: event.target.value })}
      />
      <MetricFunctionPicker
        reference={formula.id}
        operand={formula.expression.trim() || source}
        apply={expression => {
          onChange({ expression });
          input.current?.focus({ cursor: 'end' });
        }}
      />
      <MetricAliasField
        compact
        className={styles.formulaAlias}
        reference={formula.id}
        value={formula.alias}
        onChange={alias => onChange({ alias })}
      />
      <RemoveFormulaButton formula={formula} onRemove={onRemove} />
    </div>
  );
}

function MetricFunctionPicker({
  reference,
  operand,
  apply
}: {
  reference: string;
  operand: string;
  apply: (expression: string) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const options = useMemo(() => (open ? metricFormulaOptions(operand) : []), [open, operand]);
  return (
    <Dropdown
      autoFocus
      // Focusing a scrollable menu mid-scale can leave its active item outside the visible rows.
      transitionName=""
      placement="bottom"
      align={{ overflow: { shiftX: true, shiftY: true, adjustX: true, adjustY: true } }}
      open={open}
      onOpenChange={setOpen}
      trigger={['click']}
      menu={{
        className: styles.functionMenu,
        items: options.map(({ name, disabled }) => ({
          key: name,
          disabled,
          label: (
            <span className={styles.functionOption}>
              <code>{name}</code>
              <span>{t(`explore.metricComposition.functions.${name}`)}</span>
            </span>
          )
        })),
        onClick: ({ key }) => {
          const option = options.find(item => item.name === key);
          if (!option || option.disabled) return;
          setOpen(false);
          apply(option.expression);
        }
      }}
    >
      <Button
        aria-label={t('explore.metricComposition.addFunction', { ref: reference })}
        title={t('explore.metricComposition.functionHelp')}
      >
        Σ {t('explore.metricComposition.functionLabel')}
      </Button>
    </Dropdown>
  );
}

function RemoveFormulaButton({ formula, onRemove }: { formula: MetricPlan['formulas'][number]; onRemove: () => void }) {
  const { t } = useTranslation();
  return (
    <Button
      icon={<DeleteOutlined />}
      onClick={onRemove}
      aria-label={t('explore.metricComposition.removeFormula', { ref: formula.id })}
      title={t('explore.metricComposition.removeFormula', { ref: formula.id })}
    />
  );
}
