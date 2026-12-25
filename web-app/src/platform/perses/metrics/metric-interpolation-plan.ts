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

import { interpolationControl } from '@/shared/query-context/metric-interpolation-function';
import { metricTypeControl } from '@/shared/query-context/metric-type-modifier';
import { parseMetricFormula, type MetricFormulaNode } from './metric-formula';
import type { MetricPlan, MetricQueryRow } from './metric-plan';

/** Source modifiers share the authored row's read slot and reuse equal operands across formulas. */
export function metricSourceInputs(plan: MetricPlan) {
  const variants = new Map<string, MetricQueryRow>();
  const bySource = new Map<string, string[]>();
  function bind(node: MetricFormulaNode): MetricFormulaNode {
    if (node.kind === 'binary') return { ...node, left: bind(node.left), right: bind(node.right) };
    if (node.kind !== 'interpolation' && node.kind !== 'typeModifier')
      return 'operand' in node ? { ...node, operand: bind(node.operand) } : node;
    if (node.operand.kind !== 'ref') throw new Error('A metric source is required');
    const name = node.operand.name;
    const id =
      name +
      '@' +
      (node.kind === 'typeModifier' ? metricTypeControl(node.modifier) : interpolationControl(node.interpolation));
    if (!variants.has(id)) {
      const source = plan.queries.find(row => row.refId === name);
      if (!source) throw new Error('Unknown metric source');
      const options =
        node.kind === 'typeModifier' ? { typeModifier: node.modifier } : { interpolation: node.interpolation };
      variants.set(id, { ...source, refId: id, ...options });
      bySource.set(name, [...(bySource.get(name) ?? []), id]);
    }
    return { kind: 'ref', name: id };
  }
  const formulas = plan.formulas.map(formula => ({
    ...formula,
    ast: bind(parseMetricFormula(formula.expression).ast)
  }));
  return { formulas, bySource, queries: [...plan.queries, ...variants.values()] };
}
