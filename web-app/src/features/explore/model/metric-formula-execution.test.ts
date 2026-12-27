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

import { expect, it } from 'vitest';
import { selectionMode, type MetricWindowSelection } from '@/shared/query-context/metric-outlier-function';
import {
  executeMetricComposition,
  metricTemporalControl,
  type MetricPlan,
  type MetricQueryRow
} from '@/platform/perses';
import { metricFormulaOptions } from './metric-formula-functions';

const from = Date.UTC(2026, 3, 10);
const step = 300000;
const to = from + 63 * step;

function physicalMode(row: MetricQueryRow, observed?: boolean, selection?: MetricWindowSelection) {
  if (selection) return selectionMode(selection);
  if (observed) return 'observations';
  if (row.interpolation) return 'interpolation';
  if (row.typeModifier) return row.typeModifier === 'weighted' ? 'weighted' : 'type-modifier';
  return row.rollupPlan ? 'rollup' : 'raw';
}

// Simulate the physical reads selected by the composition engine, including historical and derived rows.
it.each(metricFormulaOptions('a'))(
  'executes the $name menu default with compatible source data',
  async ({ name, expression }) => {
    const plan: MetricPlan = {
      version: 1,
      queries: [
        {
          refId: 'a',
          metric: 'level',
          groupBy: 'station',
          aggregation: 'avg',
          ...(['forecast', 'anomalies', 'throughput'].includes(name) && {
            rollupPlan: { mode: 'fixed' as const, intervalSeconds: step / 1000, aggregation: 'avg' as const }
          })
        }
      ],
      formulas: [{ id: 'f1', expression }]
    };
    const result = await executeMetricComposition(
      plan,
      (row, observed, selection, earlier) => {
        const queryMode = physicalMode(row, observed, selection);
        const points = Array.from(
          { length: 64 },
          (_, i) => [from + i * step, (name === 'cutoff_max' ? -1 : 1) * (20 + i + (i % 3))] as [number, number]
        );
        const sampleOrigins = Object.fromEntries(points.map(([time]) => [time, 'observed' as const]));
        return Promise.resolve({
          refId: row.refId,
          state: earlier ? 'empty' : 'ready',
          provenance: { datasource: 'greptime-sql', queryMode, query: metricTemporalControl(row) ?? null },
          series: earlier
            ? []
            : [
                {
                  key: 'bay',
                  name: row.metric,
                  labels: { station: 'bay' },
                  points,
                  ...(row.interpolation && { sampleOrigins })
                }
              ]
        });
      },
      undefined,
      { from, to }
    );
    expect(result.formulas[0]).toMatchObject({ id: 'f1', state: 'ready' });
    expect(result.formulas[0]?.series.some(series => series.points.some(([, value]) => Number.isFinite(value)))).toBe(
      true
    );
  }
);
