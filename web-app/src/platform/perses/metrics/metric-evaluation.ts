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

import { forecastFormula } from './metric-forecast';
import { selectedFormula } from './metric-window-rank';
import { parseMetricFormula } from './metric-formula';
import { evaluateMetricExpression } from './metric-expression';
import { bindMetricRates } from './metric-rate-evaluation';
import type { MetricEvaluationPlan } from './metric-comparison-plan';
import type { MetricFormulaResult, MetricSourceResult } from './metric-composition';

export function evaluateMetricComposition(
  plan: MetricEvaluationPlan,
  sources: MetricSourceResult[],
  observations = sources,
  selections = new Map<string, MetricSourceResult>(),
  anomalies = new Map<string, MetricFormulaResult>()
) {
  return plan.formulas.map(formula => {
    const ast = formula.ast ?? parseMetricFormula(formula.expression).ast;
    if (ast.kind === 'anomalies')
      return (
        anomalies.get(formula.id) ?? {
          id: formula.id,
          expression: formula.expression,
          state: 'unavailable' as const,
          reason: 'history' as const,
          series: []
        }
      );
    if (ast.kind === 'forecast' && ast.operand.kind === 'ref') {
      const ref = ast.operand.name;
      return forecastFormula(
        formula,
        ast.forecast,
        plan.window,
        plan.queries.find(row => row.refId === ref),
        sources,
        observations
      );
    }
    if (ast.kind === 'rank' || ast.kind === 'outliers') {
      const selection = ast.kind === 'rank' ? ast.rank : ast.outliers;
      return selectedFormula(formula.id, formula.expression, selection, selections.get(formula.id));
    }
    const bound = bindMetricRates(ast, plan.queries, sources, observations);
    if (bound.reason)
      return {
        id: formula.id,
        expression: formula.expression,
        state: 'unavailable' as const,
        reason: bound.reason,
        series: []
      };
    const result = evaluateMetricExpression(formula.id, bound.ast, bound.sources, bound.rows);
    return { ...result, expression: formula.expression };
  });
}
